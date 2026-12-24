use aes_gcm::{
    aead::{Aead, KeyInit},
    Aes256Gcm, Nonce,
};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use rand::{rngs::OsRng, RngCore};
use serde::Serialize;

use crate::models::Vault;

/// Generates a modern standalone encrypted HTML file (AES-256-GCM + PBKDF2-SHA256)
/// using standard Web Crypto API — opens offline in any modern browser on Android/PC.
pub fn export_encrypted_html(vault: &Vault, master_password: &str) -> Result<String, String> {
    #[derive(Serialize)]
    struct ExportSection<'a> {
        name: &'a str,
        entries: Vec<ExportEntry<'a>>,
    }
    #[derive(Serialize)]
    struct ExportEntry<'a> {
        title: &'a str,
        login: &'a str,
        password: &'a str,
        url: &'a str,
        email: &'a str,
        notes: &'a str,
    }

    let sections: Vec<ExportSection> = vault
        .sections
        .iter()
        .filter(|s| s.deleted_at.is_none())
        .map(|s| ExportSection {
            name: &s.name,
            entries: vault
                .entries
                .iter()
                .filter(|e| e.deleted_at.is_none() && e.section_id == s.id)
                .map(|e| ExportEntry {
                    title: &e.title,
                    login: &e.login,
                    password: &e.password,
                    url: &e.url,
                    email: &e.email,
                    notes: &e.notes,
                })
                .collect(),
        })
        .collect();

    let plaintext = serde_json::to_vec(&sections).map_err(|e| e.to_string())?;
    let mut salt = [0u8; 16];
    let mut nonce = [0u8; 12];
    OsRng.fill_bytes(&mut salt);
    OsRng.fill_bytes(&mut nonce);

    // Derive key via PBKDF2-HMAC-SHA256 (compatible with browser Web Crypto API)
    let iterations: u32 = 310_000;
    let key = pbkdf2_hmac_sha256(master_password.as_bytes(), &salt, iterations);

    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|e| e.to_string())?;
    let ct = cipher
        .encrypt(Nonce::from_slice(&nonce), plaintext.as_ref())
        .map_err(|e| e.to_string())?;

    let payload = serde_json::json!({
        "salt": B64.encode(salt),
        "nonce": B64.encode(nonce),
        "iter": iterations,
        "ct": B64.encode(ct),
    });

    let html = format!(
        r#"<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>PassKeeper — Зашифрованная копия</title>
<style>
  :root {{ color-scheme: dark light; font-family: system-ui, -apple-system, sans-serif; }}
  body {{ margin:0; padding:16px; background:#0f172a; color:#f1f5f9; }}
  .card {{ max-width:720px; margin:0 auto; background:#1e293b; border-radius:16px; padding:20px; box-shadow:0 12px 30px rgba(0,0,0,.35); }}
  input, button {{ font:inherit; border-radius:10px; border:1px solid #334155; padding:10px 14px; }}
  input {{ width:100%; box-sizing:border-box; background:#0f172a; color:#f8fafc; }}
  button {{ background:#4f46e5; color:#fff; border:none; cursor:pointer; font-weight:600; }}
  button.sec {{ background:#334155; padding:6px 10px; font-size:12px; }}
  .item {{ border:1px solid #334155; border-radius:12px; padding:12px; margin-top:10px; background:#0f172a; }}
  .row {{ display:flex; justify-content:space-between; gap:8px; align-items:center; margin-top:6px; font-size:14px; word-break:break-all; }}
  .muted {{ color:#94a3b8; font-size:12px; }}
  #err {{ color:#f87171; margin-top:8px; font-size:14px; }}
  #vault {{ display:none; }}
</style>
</head>
<body>
<div class="card" id="lock">
  <h2 style="margin-top:0">PassKeeper — Экстренная копия</h2>
  <p class="muted">Зашифровано AES-256-GCM. Расшифровка происходит локально в браузере.</p>
  <form id="f">
    <input type="password" id="pw" placeholder="Мастер-пароль" autocomplete="current-password" required>
    <button type="submit" style="width:100%;margin-top:12px">Открыть</button>
    <div id="err"></div>
  </form>
</div>
<div class="card" id="vault">
  <input id="q" placeholder="Поиск по названию, логину, сайту..." style="margin-bottom:12px">
  <div id="list"></div>
</div>
<script>
const P = {payload};
const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
let DATA = [];
function esc(s) {{ return String(s||'').replace(/[&<>"]/g, c => ({{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}}[c])); }}
function render(q='') {{
  const ql = q.toLowerCase();
  const list = document.getElementById('list');
  let html = '';
  for (const sec of DATA) {{
    const items = (sec.entries||[]).filter(e =>
      !ql || [sec.name,e.title,e.login,e.url,e.email,e.notes].some(x => (x||'').toLowerCase().includes(ql))
    );
    if (!items.length) continue;
    html += `<h3 style="margin:18px 0 6px;color:#38bdf8">${{esc(sec.name)}}</h3>`;
    for (const e of items) {{
      html += `<div class="item"><strong>${{esc(e.title)}}</strong>`;
      if (e.login) html += `<div class="row"><span class="muted">Логин: ${{esc(e.login)}}</span><button class="sec" onclick="navigator.clipboard.writeText(${{JSON.stringify(e.login)}})">Коп.</button></div>`;
      if (e.password) html += `<div class="row"><span class="muted">Пароль: ••••••</span><button class="sec" onclick="navigator.clipboard.writeText(${{JSON.stringify(e.password)}})">Коп.</button></div>`;
      if (e.url) html += `<div class="row"><span class="muted">Web: ${{esc(e.url)}}</span></div>`;
      if (e.email) html += `<div class="row"><span class="muted">E-mail: ${{esc(e.email)}}</span></div>`;
      if (e.notes) html += `<div class="row"><span class="muted">${{esc(e.notes)}}</span></div>`;
      html += `</div>`;
    }}
  }}
  list.innerHTML = html || '<p class="muted">Ничего не найдено</p>';
}}
document.getElementById('q').addEventListener('input', e => render(e.target.value));
document.getElementById('f').addEventListener('submit', async e => {{
  e.preventDefault();
  document.getElementById('err').textContent = '';
  try {{
    const pw = document.getElementById('pw').value;
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey({{name:'PBKDF2', salt:b64(P.salt), iterations:P.iter, hash:'SHA-256'}}, base, {{name:'AES-GCM', length:256}}, false, ['decrypt']);
    const plain = await crypto.subtle.decrypt({{name:'AES-GCM', iv:b64(P.nonce)}}, key, b64(P.ct));
    DATA = JSON.parse(new TextDecoder().decode(plain));
    document.getElementById('lock').style.display = 'none';
    document.getElementById('vault').style.display = 'block';
    render();
  }} catch {{
    document.getElementById('err').textContent = 'Неверный пароль или файл повреждён';
  }}
}});
</script>
</body>
</html>"#
    );

    Ok(html)
}

// Compact pure-Rust PBKDF2-HMAC-SHA256 using minimal SHA-256 implementation (no extra crates needed).
fn pbkdf2_hmac_sha256(password: &[u8], salt: &[u8], iterations: u32) -> [u8; 32] {
    let mut block_salt = Vec::with_capacity(salt.len() + 4);
    block_salt.extend_from_slice(salt);
    block_salt.extend_from_slice(&1u32.to_be_bytes());

    let mut u = hmac_sha256(password, &block_salt);
    let mut result = u;
    for _ in 1..iterations {
        u = hmac_sha256(password, &u);
        for (r, x) in result.iter_mut().zip(u.iter()) {
            *r ^= *x;
        }
    }
    result
}

fn hmac_sha256(key: &[u8], data: &[u8]) -> [u8; 32] {
    let mut k_pad = [0u8; 64];
    if key.len() > 64 {
        let hashed = sha256(key);
        k_pad[..32].copy_from_slice(&hashed);
    } else {
        k_pad[..key.len()].copy_from_slice(key);
    }
    let mut ipad = [0x36u8; 64];
    let mut opad = [0x5cu8; 64];
    for i in 0..64 {
        ipad[i] ^= k_pad[i];
        opad[i] ^= k_pad[i];
    }
    let mut inner = Vec::with_capacity(64 + data.len());
    inner.extend_from_slice(&ipad);
    inner.extend_from_slice(data);
    let inner_hash = sha256(&inner);

    let mut outer = Vec::with_capacity(64 + 32);
    outer.extend_from_slice(&opad);
    outer.extend_from_slice(&inner_hash);
    sha256(&outer)
}

fn sha256(data: &[u8]) -> [u8; 32] {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
        0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
    ];
    let bit_len = (data.len() as u64) * 8;
    let mut msg = data.to_vec();
    msg.push(0x80);
    while (msg.len() % 64) != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());

    for chunk in msg.chunks_exact(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                chunk[i * 4],
                chunk[i * 4 + 1],
                chunk[i * 4 + 2],
                chunk[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = hh.wrapping_add(s1).wrapping_add(ch).wrapping_add(K[i]).wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }
        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
        h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g);
        h[7] = h[7].wrapping_add(hh);
    }

    let mut out = [0u8; 32];
    for (i, word) in h.iter().enumerate() {
        out[i * 4..(i + 1) * 4].copy_from_slice(&word.to_be_bytes());
    }
    out
}
