use std::collections::HashMap;

use crate::models::{Entry, PasswordHistoryItem, Section, Vault};

/// Merges two vaults cleanly by UUID + updated_at timestamps with soft-delete tombstones.
/// Returns (merged_vault, changed_relative_to_local).
pub fn merge_vaults(local: &Vault, remote: &Vault) -> (Vault, bool) {
    let mut changed = false;

    // 1. Merge Sections
    let mut sections_map: HashMap<String, Section> = HashMap::new();
    for s in &local.sections {
        sections_map.insert(s.id.clone(), s.clone());
    }
    for r in &remote.sections {
        match sections_map.get(&r.id) {
            None => {
                sections_map.insert(r.id.clone(), r.clone());
                changed = true;
            }
            Some(l) => {
                let l_stamp = section_effective_time(l);
                let r_stamp = section_effective_time(r);
                if r_stamp > l_stamp {
                    sections_map.insert(r.id.clone(), r.clone());
                    changed = true;
                }
            }
        }
    }

    let mut sections: Vec<Section> = sections_map.into_values().collect();
    sections.sort_by(|a, b| a.sort_order.cmp(&b.sort_order).then_with(|| a.name.cmp(&b.name)));

    // 2. Merge Entries
    let mut entries_map: HashMap<String, Entry> = HashMap::new();
    for e in &local.entries {
        entries_map.insert(e.id.clone(), e.clone());
    }
    for r in &remote.entries {
        match entries_map.get(&r.id) {
            None => {
                entries_map.insert(r.id.clone(), r.clone());
                changed = true;
            }
            Some(l) => {
                let l_stamp = entry_effective_time(l);
                let r_stamp = entry_effective_time(r);
                if r_stamp > l_stamp {
                    let mut winner = r.clone();
                    winner.history = merge_history(&l.history, &r.history, &l.password, &r.password, l.updated_at);
                    entries_map.insert(r.id.clone(), winner);
                    changed = true;
                } else if l_stamp == r_stamp && l != r {
                    // Preserve any different password into history without losing data
                    let mut winner = l.clone();
                    let merged_hist = merge_history(&l.history, &r.history, &r.password, &l.password, r.updated_at);
                    if merged_hist != l.history {
                        winner.history = merged_hist;
                        entries_map.insert(l.id.clone(), winner);
                        changed = true;
                    }
                } else {
                    let merged_hist = merge_history(&l.history, &r.history, &r.password, &l.password, r.updated_at);
                    if merged_hist != l.history {
                        let mut winner = l.clone();
                        winner.history = merged_hist;
                        entries_map.insert(l.id.clone(), winner);
                        changed = true;
                    }
                }
            }
        }
    }

    let mut entries: Vec<Entry> = entries_map.into_values().collect();
    entries.sort_by(|a, b| a.sort_order.cmp(&b.sort_order).then_with(|| a.title.cmp(&b.title)));

    let updated_at = local.updated_at.max(remote.updated_at);
    let schema_version = local.schema_version.max(remote.schema_version);

    (
        Vault {
            schema_version,
            updated_at,
            sections,
            entries,
        },
        changed,
    )
}

fn section_effective_time(s: &Section) -> i64 {
    s.deleted_at.unwrap_or(0).max(s.updated_at)
}

fn entry_effective_time(e: &Entry) -> i64 {
    e.deleted_at.unwrap_or(0).max(e.updated_at)
}

fn merge_history(
    hist_a: &[PasswordHistoryItem],
    hist_b: &[PasswordHistoryItem],
    loser_password: &str,
    winner_password: &str,
    loser_updated_at: i64,
) -> Vec<PasswordHistoryItem> {
    let mut out: Vec<PasswordHistoryItem> = Vec::new();
    for item in hist_a.iter().chain(hist_b.iter()) {
        if !out
            .iter()
            .any(|x| x.password == item.password && x.changed_at == item.changed_at)
        {
            out.push(item.clone());
        }
    }
    if !loser_password.is_empty()
        && loser_password != winner_password
        && !out.iter().any(|x| x.password == loser_password)
    {
        out.push(PasswordHistoryItem {
            password: loser_password.to_string(),
            changed_at: loser_updated_at,
        });
    }
    out.sort_by(|a, b| b.changed_at.cmp(&a.changed_at));
    out.truncate(20);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mk_entry(id: &str, sec: &str, title: &str, pass: &str, updated_at: i64, deleted_at: Option<i64>) -> Entry {
        Entry {
            id: id.into(),
            section_id: sec.into(),
            title: title.into(),
            login: "u".into(),
            password: pass.into(),
            url: "".into(),
            email: "".into(),
            notes: "".into(),
            favorite: false,
            tags: vec![],
            sort_order: 0,
            history: vec![],
            created_at: 1,
            updated_at,
            deleted_at,
        }
    }

    #[test]
    fn merges_disjoint_additions() {
        let mut local = Vault::empty();
        let sec = local.sections[0].id.clone();
        local.entries.push(mk_entry("e1", &sec, "Site 1", "p1", 100, None));

        let mut remote = local.clone();
        remote.entries.clear();
        remote.entries.push(mk_entry("e2", &sec, "Site 2", "p2", 200, None));

        let (merged, changed) = merge_vaults(&local, &remote);
        assert!(changed);
        assert_eq!(merged.entries.len(), 2);
    }

    #[test]
    fn newer_update_wins_and_saves_old_password_in_history() {
        let mut local = Vault::empty();
        let sec = local.sections[0].id.clone();
        local.entries.push(mk_entry("e1", &sec, "Mail", "old_pass", 100, None));

        let mut remote = local.clone();
        remote.entries[0] = mk_entry("e1", &sec, "Mail", "new_pass", 250, None);

        let (merged, changed) = merge_vaults(&local, &remote);
        assert!(changed);
        assert_eq!(merged.entries[0].password, "new_pass");
        assert!(merged.entries[0].history.iter().any(|h| h.password == "old_pass"));
    }

    #[test]
    fn tombstone_prevents_resurrection() {
        let mut local = Vault::empty();
        let sec = local.sections[0].id.clone();
        local.entries.push(mk_entry("e1", &sec, "Old", "p", 100, None));

        let mut remote = local.clone();
        remote.entries[0].deleted_at = Some(300);
        remote.entries[0].updated_at = 300;

        let (merged, changed) = merge_vaults(&local, &remote);
        assert!(changed);
        assert_eq!(merged.entries[0].deleted_at, Some(300));
    }
}
