use base64::{engine::general_purpose::STANDARD as B64, Engine};
use chrono::Utc;
use encoding_rs::WINDOWS_1251;
use regex::Regex;
use uuid::Uuid;

use crate::models::{Entry, Section};

fn rc4_bytes(data: &[u8], key: &[u8]) -> Vec<u8> {
    if data.is_empty() || key.is_empty() {
        return Vec::new();
    }
    let mut s = [0u8; 256];
    for (i, item) in s.iter_mut().enumerate() {
        *item = i as u8;
    }
    let mut j: usize = 0;
    for i in 0..256 {
        j = (j + s[i] as usize + key[i % key.len()] as usize) & 0xff;
        s.swap(i, j);
    }
    let mut out = Vec::with_capacity(data.len());
    let mut i: usize = 0;
    j = 0;
    for &b in data {
        i = (i + 1) & 0xff;
        j = (j + s[i] as usize) & 0xff;
        s.swap(i, j);
        let k = s[(s[i] as usize + s[j] as usize) & 0xff];
        out.push(b ^ k);
    }
    out
}

fn rc4_decrypt_base64_to_utf8(b64_text: &str, key_win1251: &[u8]) -> Result<String, String> {
    let cleaned: String = b64_text.chars().filter(|c| !c.is_whitespace()).collect();
    let cipher = B64
        .decode(cleaned)
        .map_err(|e| format!("Ошибка Base64 в Outfile.html: {e}"))?;
    let plain_bytes = rc4_bytes(&cipher, key_win1251);
    let (decoded, _, _) = WINDOWS_1251.decode(&plain_bytes);
    Ok(decoded.into_owned())
}

fn pk_checksum(bytes: &[u8]) -> u64 {
    bytes
        .iter()
        .enumerate()
        .map(|(idx, &b)| (b as u64) * ((idx as u64) + 1))
        .sum()
}

fn strip_html_tags(input: &str) -> String {
    let re_br = Regex::new(r"(?i)<br\s*/?>").unwrap();
    let with_newlines = re_br.replace_all(input, "\n");
    let re_tags = Regex::new(r"<[^>]*>").unwrap();
    let stripped = re_tags.replace_all(&with_newlines, "");
    html_escape::decode_html_entities(&stripped)
        .replace('\u{00a0}', " ")
        .trim()
        .to_string()
}

/// Parses an encrypted Password Keeper v2.7.6 Outfile.html (Windows-1251 + Base64 + RC4).
pub fn parse_pk_outfile_html(
    raw_bytes: &[u8],
    master_password: &str,
) -> Result<(Vec<Section>, Vec<Entry>), String> {
    if master_password.is_empty() {
        return Err("Введите мастер-пароль от старой базы".into());
    }

    let (html, _, _) = WINDOWS_1251.decode(raw_bytes);
    let (key_cow, _, _) = WINDOWS_1251.encode(master_password);
    let key_bytes = key_cow.as_ref();

    // 1. Verify checksum using PK 2.7.6 chkp() formula
    let re_chk = Regex::new(r"return\s+c\s*==\s*(\d+)\s*;").unwrap();
    let re_p = Regex::new(r#"p\s*=\s*['"]([^'"]+)['"]"#).unwrap();
    let re_r = Regex::new(r"r\s*=\s*(\d+)\s*;").unwrap();

    let expected_chk: u64 = re_chk
        .captures(&html)
        .and_then(|c| c.get(1))
        .and_then(|m| m.as_str().parse().ok())
        .ok_or_else(|| "Файл не похож на Outfile.html из Хранителя паролей v2.7.6".to_string())?;

    let p_b64 = re_p
        .captures(&html)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str())
        .ok_or_else(|| "Не найдена проверочная строка в Outfile.html".to_string())?;

    let p_cipher = B64
        .decode(p_b64)
        .map_err(|_| "Повреждённая контрольная строка в Outfile.html".to_string())?;
    let p_plain = rc4_bytes(&p_cipher, key_bytes);
    if pk_checksum(&p_plain) != expected_chk {
        return Err("Неверный мастер-пароль от старой базы Outfile.html".into());
    }

    let section_count: usize = re_r
        .captures(&html)
        .and_then(|c| c.get(1))
        .and_then(|m| m.as_str().parse().ok())
        .unwrap_or(0);

    let now = Utc::now().timestamp_millis();
    let mut sections = Vec::new();
    let mut entries = Vec::new();

    for idx in 0..section_count {
        let r_pat = format!(r#"id\s*=\s*['"]r{idx}['"][^>]*title\s*=\s*['"]([^'"]*)['"]"#);
        let t_pat = format!(r#"id\s*=\s*['"]t{idx}['"][^>]*title\s*=\s*['"]([^'"]*)['"]"#);
        let re_rn = Regex::new(&r_pat).unwrap();
        let re_tn = Regex::new(&t_pat).unwrap();

        let sec_name_raw = re_rn
            .captures(&html)
            .and_then(|c| c.get(1))
            .map(|m| m.as_str())
            .unwrap_or("");
        let sec_body_raw = re_tn
            .captures(&html)
            .and_then(|c| c.get(1))
            .map(|m| m.as_str())
            .unwrap_or("");

        let sec_name = if sec_name_raw.is_empty() {
            format!("Раздел {}", idx + 1)
        } else {
            strip_html_tags(&rc4_decrypt_base64_to_utf8(sec_name_raw, key_bytes)?)
        };

        let sec_id = Uuid::new_v4().to_string();
        sections.push(Section {
            id: sec_id.clone(),
            name: if sec_name.is_empty() {
                format!("Раздел {}", idx + 1)
            } else {
                sec_name
            },
            sort_order: idx as i32,
            updated_at: now,
            deleted_at: None,
        });

        if !sec_body_raw.is_empty() {
            let body_html = rc4_decrypt_base64_to_utf8(sec_body_raw, key_bytes)?;
            let parsed = parse_section_html(&body_html, &sec_id, now);
            entries.extend(parsed);
        }
    }

    Ok((sections, entries))
}

fn parse_section_html(html: &str, section_id: &str, now: i64) -> Vec<Entry> {
    let re_tr = Regex::new(r"(?is)<tr[^>]*>(.*?)</tr>").unwrap();
    let re_td = Regex::new(r"(?is)<td[^>]*>(.*?)</td>").unwrap();

    let mut entries = Vec::new();
    let mut current: Option<Entry> = None;

    let flush = |cur: &mut Option<Entry>, list: &mut Vec<Entry>| {
        if let Some(e) = cur.take() {
            if !e.title.is_empty()
                || !e.login.is_empty()
                || !e.password.is_empty()
                || !e.url.is_empty()
                || !e.email.is_empty()
                || !e.notes.is_empty()
            {
                list.push(e);
            }
        }
    };

    let new_entry = |title: String, order: i32| Entry {
        id: Uuid::new_v4().to_string(),
        section_id: section_id.to_string(),
        title,
        login: String::new(),
        password: String::new(),
        url: String::new(),
        email: String::new(),
        notes: String::new(),
        favorite: false,
        tags: Vec::new(),
        sort_order: order,
        history: Vec::new(),
        created_at: now,
        updated_at: now,
        deleted_at: None,
    };

    let rows: Vec<String> = re_tr
        .captures_iter(html)
        .filter_map(|c| c.get(1).map(|m| m.as_str().to_string()))
        .collect();

    if rows.is_empty() {
        // Fallback: split by <hr> or treat whole body as lines
        let re_hr = Regex::new(r"(?i)<hr[^>]*>").unwrap();
        for (i, chunk) in re_hr.split(html).enumerate() {
            let text = strip_html_tags(chunk);
            if !text.is_empty() {
                let mut e = new_entry(
                    text.lines().next().unwrap_or("Запись").trim().to_string(),
                    i as i32,
                );
                apply_labeled_lines(&mut e, &text);
                entries.push(e);
            }
        }
        return entries;
    }

    for row in rows {
        let cells: Vec<String> = re_td
            .captures_iter(&row)
            .filter_map(|c| c.get(1).map(|m| strip_html_tags(m.as_str())))
            .collect();

        if cells.is_empty() {
            continue;
        }

        if cells.len() >= 2 {
            let label = cells[0].to_lowercase().trim_end_matches(':').trim().to_string();
            let value = cells[1].trim().to_string();

            if label.is_empty() && value.is_empty() {
                continue;
            }

            if matches!(label.as_str(), "аккаунт" | "account" | "название" | "имя") {
                flush(&mut current, &mut entries);
                current = Some(new_entry(value, entries.len() as i32));
                continue;
            }

            if current.is_none() {
                current = Some(new_entry(
                    if !value.is_empty() {
                        value.clone()
                    } else {
                        "Без названия".into()
                    },
                    entries.len() as i32,
                ));
            }
            let e = current.as_mut().unwrap();
            match label.as_str() {
                "логин" | "login" | "пользователь" | "user" | "username" => e.login = value,
                "пароль" | "password" | "pass" => e.password = value,
                "web" | "сайт" | "url" | "адрес" | "www" => e.url = value,
                "e-mail" | "email" | "почта" | "mail" => e.email = value,
                "комментарий" | "коммент" | "comment" | "примечание" | "notes" => {
                    append_note(&mut e.notes, &value)
                }
                _ => {
                    let line = format!("{}: {}", cells[0].trim(), value);
                    append_note(&mut e.notes, &line);
                }
            }
        } else {
            let text = cells[0].trim().to_string();
            if text.is_empty() {
                continue;
            }
            // In PK 2.7.6, sometimes the account header is a single colspan cell
            if !text.contains(':') {
                flush(&mut current, &mut entries);
                current = Some(new_entry(text, entries.len() as i32));
            } else {
                if current.is_none() {
                    current = Some(new_entry("Запись".into(), entries.len() as i32));
                }
                if let Some(e) = current.as_mut() {
                    apply_labeled_lines(e, &text);
                }
            }
        }
    }

    flush(&mut current, &mut entries);
    entries
}

fn apply_labeled_lines(e: &mut Entry, text: &str) {
    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Some((k, v)) = trimmed.split_once(':') {
            let label = k.trim().to_lowercase();
            let val = v.trim().to_string();
            match label.as_str() {
                "аккаунт" | "account" => e.title = val,
                "логин" | "login" => e.login = val,
                "пароль" | "password" => e.password = val,
                "web" | "url" | "сайт" => e.url = val,
                "e-mail" | "email" | "почта" => e.email = val,
                "комментарий" | "comment" | "примечание" => append_note(&mut e.notes, &val),
                _ => append_note(&mut e.notes, trimmed),
            }
        } else if trimmed != e.title {
            append_note(&mut e.notes, trimmed);
        }
    }
}

fn append_note(notes: &mut String, extra: &str) {
    if extra.is_empty() {
        return;
    }
    if !notes.is_empty() {
        notes.push('\n');
    }
    notes.push_str(extra);
}

/// Parses XML export produced by Password Keeper v2.7.6.
/// Supports both:
/// 1. Native PK v2.7.6 format:
///    `<Section name="..."><Account name="Аккаунт" value="Title"><Item name="Логин">...</Item></Account></Section>`
/// 2. Generic tag-based format (`<login>`, `<password>`, `<url>`, `<email>`, `<notes>`).
pub fn parse_pk_xml(xml_bytes: &[u8]) -> Result<(Vec<Section>, Vec<Entry>), String> {
    let header_probe = String::from_utf8_lossy(&xml_bytes[..xml_bytes.len().min(160)]).to_lowercase();
    let text = if xml_bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        String::from_utf8_lossy(&xml_bytes[3..]).into_owned()
    } else if header_probe.contains("windows-1251") || header_probe.contains("cp1251") {
        let (decoded, _, _) = WINDOWS_1251.decode(xml_bytes);
        decoded.into_owned()
    } else if std::str::from_utf8(xml_bytes).is_ok() {
        String::from_utf8_lossy(xml_bytes).into_owned()
    } else {
        let (decoded, _, _) = WINDOWS_1251.decode(xml_bytes);
        decoded.into_owned()
    };

    let now = Utc::now().timestamp_millis();
    // Use per-tag regexes (Rust regex crate has no backreferences) so `<Account>` never closes at `</Item>`.
    let re_section = Regex::new(r#"(?is)<section\b([^>]*)>(.*?)</section>"#).unwrap();
    let re_razdel = Regex::new(r#"(?is)<razdel\b([^>]*)>(.*?)</razdel>"#).unwrap();
    let re_group = Regex::new(r#"(?is)<group\b([^>]*)>(.*?)</group>"#).unwrap();

    let re_account_tag = Regex::new(r#"(?is)<account\b([^>]*)>(.*?)</account>"#).unwrap();
    let re_entry_tag = Regex::new(r#"(?is)<entry\b([^>]*)>(.*?)</entry>"#).unwrap();
    let re_record_tag = Regex::new(r#"(?is)<record\b([^>]*)>(.*?)</record>"#).unwrap();
    let re_item_block = Regex::new(r#"(?is)<item\b([^>]*)>(.*?)</item>"#).unwrap();

    let re_attr = Regex::new(r#"(?is)\b([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')"#).unwrap();
    let re_kv_item = Regex::new(r#"(?is)<item\b([^>]*)>(.*?)</item>"#).unwrap();

    let section_caps: Vec<_> = if re_section.is_match(&text) {
        re_section.captures_iter(&text).collect()
    } else if re_razdel.is_match(&text) {
        re_razdel.captures_iter(&text).collect()
    } else {
        re_group.captures_iter(&text).collect()
    };

    let get_attr = |attrs: &str, wanted: &[&str]| -> String {
        for cap in re_attr.captures_iter(attrs) {
            let key = cap.get(1).map(|m| m.as_str()).unwrap_or("").to_lowercase();
            if wanted.iter().any(|w| *w == key) {
                let raw = cap
                    .get(2)
                    .or_else(|| cap.get(3))
                    .map(|m| m.as_str())
                    .unwrap_or("");
                return html_escape::decode_html_entities(raw).trim().to_string();
            }
        }
        String::new()
    };

    let extract_tag = |block: &str, names: &[&str]| -> String {
        for n in names {
            let pat = format!(r"(?is)<{n}[^>]*>(.*?)</{n}>");
            if let Ok(re) = Regex::new(&pat) {
                if let Some(cap) = re.captures(block).and_then(|c| c.get(1)) {
                    return html_escape::decode_html_entities(cap.as_str())
                        .trim()
                        .to_string();
                }
            }
        }
        String::new()
    };

    let mut sections = Vec::new();
    let mut entries = Vec::new();

    for (s_idx, cap) in section_caps.into_iter().enumerate() {
        let s_attrs = cap.get(1).map(|m| m.as_str()).unwrap_or("");
        let s_name = get_attr(s_attrs, &["name", "title", "value"]);
        let body = cap.get(2).map(|m| m.as_str()).unwrap_or("");
        let sec_id = Uuid::new_v4().to_string();
        sections.push(Section {
            id: sec_id.clone(),
            name: if s_name.is_empty() {
                format!("Раздел {}", s_idx + 1)
            } else {
                s_name
            },
            sort_order: s_idx as i32,
            updated_at: now,
            deleted_at: None,
        });

        let account_caps: Vec<_> = if re_account_tag.is_match(body) {
            re_account_tag.captures_iter(body).collect()
        } else if re_entry_tag.is_match(body) {
            re_entry_tag.captures_iter(body).collect()
        } else if re_record_tag.is_match(body) {
            re_record_tag.captures_iter(body).collect()
        } else {
            re_item_block.captures_iter(body).collect()
        };

        for item_cap in account_caps {
            let acc_attrs = item_cap.get(1).map(|m| m.as_str()).unwrap_or("");
            let block = item_cap.get(2).map(|m| m.as_str()).unwrap_or("");

            // Native PK v2.7.6 puts fixed label "Аккаунт" in `name` and actual title in `value`.
            let attr_value = get_attr(acc_attrs, &["value"]);
            let attr_name = get_attr(acc_attrs, &["name", "title"]);
            let mut title = if !attr_value.is_empty() {
                attr_value
            } else if !attr_name.eq_ignore_ascii_case("аккаунт")
                && !attr_name.eq_ignore_ascii_case("account")
            {
                attr_name
            } else {
                String::new()
            };

            let mut login = String::new();
            let mut password = String::new();
            let mut url = String::new();
            let mut email = String::new();
            let mut notes = String::new();

            // 1. Parse native PK v2.7.6 `<Item name="...">...</Item>` pairs
            let mut found_kv = false;
            for kv in re_kv_item.captures_iter(block) {
                let item_attrs = kv.get(1).map(|m| m.as_str()).unwrap_or("");
                let raw_field = get_attr(item_attrs, &["name", "title", "key"]);
                if raw_field.is_empty() {
                    continue;
                }
                found_kv = true;
                let field_lower = raw_field.to_lowercase().trim_end_matches(':').trim().to_string();
                let val_raw = kv.get(2).map(|m| m.as_str()).unwrap_or("");
                let val = html_escape::decode_html_entities(val_raw)
                    .replace("\r\n", "\n")
                    .trim()
                    .to_string();

                match field_lower.as_str() {
                    "аккаунт" | "account" | "название" | "имя" => {
                        if title.is_empty() {
                            title = val;
                        }
                    }
                    "логин" | "login" | "пользователь" | "user" | "username" => login = val,
                    "пароль" | "password" | "pass" => password = val,
                    "web" | "сайт" | "url" | "адрес" | "www" => url = val,
                    "e-mail" | "email" | "почта" | "mail" => email = val,
                    "комментарий" | "коммент" | "comment" | "примечание" | "notes" | "note" => {
                        append_note(&mut notes, &val)
                    }
                    _ => {
                        if !val.is_empty() {
                            append_note(&mut notes, &format!("{raw_field}: {val}"));
                        }
                    }
                }
            }

            // 2. Fallback to tag-based format if no `<Item name="...">` pairs existed
            if !found_kv {
                if title.is_empty() {
                    title = extract_tag(block, &["name", "title", "account"]);
                }
                login = extract_tag(block, &["login", "user", "username"]);
                password = extract_tag(block, &["password", "pass"]);
                url = extract_tag(block, &["web", "url", "site", "www"]);
                email = extract_tag(block, &["email", "e-mail", "mail"]);
                notes = extract_tag(block, &["comment", "notes", "note", "desc"]);
            }

            if title.is_empty()
                && login.is_empty()
                && password.is_empty()
                && url.is_empty()
                && email.is_empty()
                && notes.is_empty()
            {
                continue;
            }
            entries.push(Entry {
                id: Uuid::new_v4().to_string(),
                section_id: sec_id.clone(),
                title: if title.is_empty() {
                    "Без названия".into()
                } else {
                    title
                },
                login,
                password,
                url,
                email,
                notes,
                favorite: false,
                tags: Vec::new(),
                sort_order: entries.len() as i32,
                history: Vec::new(),
                created_at: now,
                updated_at: now,
                deleted_at: None,
            });
        }
    }

    if sections.is_empty() && entries.is_empty() {
        return Err("Не удалось распознать разделы или записи в XML-файле".into());
    }

    Ok((sections, entries))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rc4_enc_b64(text_utf8: &str, pass: &str) -> String {
        let (t_bytes, _, _) = WINDOWS_1251.encode(text_utf8);
        let (k_bytes, _, _) = WINDOWS_1251.encode(pass);
        B64.encode(rc4_bytes(&t_bytes, &k_bytes))
    }

    #[test]
    fn imports_synthetic_pk_outfile_html() {
        let pass = "secret123";
        let check_str = "CHECK_PK_276";
        let (chk_bytes, _, _) = WINDOWS_1251.encode(check_str);
        let chk = pk_checksum(&chk_bytes);

        let p_b64 = rc4_enc_b64(check_str, pass);
        let r0_b64 = rc4_enc_b64("Форумы", pass);
        let table_html = "<table>\
            <tr><td>Аккаунт</td><td>Тестовый форум</td></tr>\
            <tr><td>Логин</td><td>ivan71</td></tr>\
            <tr><td>Пароль</td><td>Qwerty!23</td></tr>\
            <tr><td>Web</td><td>https://forum.example.ru</td></tr>\
            <tr><td>E-mail</td><td>ivan@example.ru</td></tr>\
            <tr><td>Комментарий</td><td>Важная заметка</td></tr>\
            </table>";
        let t0_b64 = rc4_enc_b64(table_html, pass);

        let html = format!(
            "<html><head></head><body>\
            <div id='r0' title=\"{r0_b64}\"></div>\
            <div id='t0' title=\"{t0_b64}\"></div>\
            <script>function chkp(){{var c=0;return c=={chk};}}r=1;p='{p_b64}';</script>\
            </body></html>"
        );
        let (raw, _, _) = WINDOWS_1251.encode(&html);

        let (sections, entries) = parse_pk_outfile_html(&raw, pass).expect("parse ok");
        assert_eq!(sections.len(), 1);
        assert_eq!(sections[0].name, "Форумы");
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].title, "Тестовый форум");
        assert_eq!(entries[0].login, "ivan71");
        assert_eq!(entries[0].password, "Qwerty!23");
        assert_eq!(entries[0].url, "https://forum.example.ru");
        assert_eq!(entries[0].email, "ivan@example.ru");
        assert_eq!(entries[0].notes, "Важная заметка");

        assert!(parse_pk_outfile_html(&raw, "wrong").is_err());
    }

    #[test]
    fn imports_real_pk_xml_format() {
        let xml = "<?xml version=\"1.0\" encoding=\"windows-1251\"?>\n\
            <Root Date=\"24.12.2026\" Source=\"Password Keeper v2.7.6\">\n\
            \t<Section name=\"Форумы\">\n\
            \t\t<Account name=\"Аккаунт\" value=\"Тестовый сайт\">\n\
            \t\t\t<Item name=\"Логин\">user71</Item>\n\
            \t\t\t<Item name=\"Пароль\">pass&amp;123</Item>\n\
            \t\t\t<Item name=\"Web\">https://example.ru</Item>\n\
            \t\t\t<Item name=\"E-mail\">u@example.ru</Item>\n\
            \t\t\t<Item name=\"Комментарий\">Строка 1\r\nСтрока 2</Item>\n\
            \t\t</Account>\n\
            \t\t<Account name=\"Аккаунт\" value=\"Без ссылки\">\n\
            \t\t\t<Item name=\"Логин\">anna</Item>\n\
            \t\t\t<Item name=\"Пароль\">abc456</Item>\n\
            \t\t</Account>\n\
            \t</Section>\n\
            </Root>";
        let (raw, _, _) = WINDOWS_1251.encode(xml);
        let (sections, entries) = parse_pk_xml(&raw).expect("xml parse ok");
        assert_eq!(sections.len(), 1);
        assert_eq!(sections[0].name, "Форумы");
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].title, "Тестовый сайт");
        assert_eq!(entries[0].login, "user71");
        assert_eq!(entries[0].password, "pass&123");
        assert_eq!(entries[0].url, "https://example.ru");
        assert_eq!(entries[0].email, "u@example.ru");
        assert_eq!(entries[0].notes, "Строка 1\nСтрока 2");
        assert_eq!(entries[1].title, "Без ссылки");
        assert_eq!(entries[1].login, "anna");
        assert_eq!(entries[1].password, "abc456");
    }
}
