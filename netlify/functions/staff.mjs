import { getStore } from "@netlify/blobs";
export const config = { path: ["/api/orders", "/api/confirm", "/api/scan"] };
const J = (d, s = 200) => Response.json(d, { status: s });
// Normalise une clé : décode l'encodage URL éventuel, supprime espaces, retours à la ligne et guillemets parasites.
const clean = (v) => {
  let s = String(v ?? "");
  try { s = decodeURIComponent(s); } catch {}
  return s.normalize("NFC").replace(/[\s\u200B-\u200D\uFEFF]+/g, "").replace(/^["']+|["']+$/g, "");
};
const S = (n) => getStore({ name: n, consistency: "strong" });
export default async (req) => {
  const p = new URL(req.url).pathname, k = clean(req.headers.get("x-key"));
  const A = clean(process.env.ADMIN_KEY), SK = clean(process.env.SCAN_KEY);
  const admin = !!k && !!A && k === A;
  const scan = admin || (!!k && !!SK && k === SK);
  const o = S("orders"), t = S("tickets"), used = S("used");
  if (p === "/api/orders" && admin) {
    const { blobs } = await o.list();
    const all = await Promise.all(blobs.map((b) => o.get(b.key, { type: "json" })));
    return J(all.filter(Boolean).sort((a, b) => b.at - a.at));
  }
  if (p === "/api/confirm" && admin && req.method === "POST") {
    const { id, action } = await req.json(), ord = await o.get(String(id), { type: "json" });
    if (!ord) return J({ error: "Introuvable" }, 404);
    if (action === "reject") ord.status = "rejected";
    else if (ord.status === "pending") {
      ord.codes = []; ord.nums = [];
      const meta = S("meta"); let n = Number(await meta.get("n")) || 0;
      for (let i = 0; i < ord.qty; i++) {
        const code = crypto.randomUUID().replace(/-/g, "").slice(0, 16); n++;
        await t.setJSON(code, { name: ord.name, label: ord.label, order: ord.ref, n });
        ord.codes.push(code); ord.nums.push(n);
      }
      await meta.set("n", String(n));
      ord.status = "paid";
    }
    await o.setJSON(ord.id, ord);
    return J(ord);
  }
  if (p === "/api/scan" && scan && req.method === "POST") {
    const body = await req.json().catch(() => ({}));
    if (body.check) return J({ ok: true });
    const c = String(body.code ?? "").trim();
    const tk = /^[a-f0-9]{16}$/.test(c) ? await t.get(c, { type: "json" }) : null;
    if (!tk) return J({ ok: false, reason: "Billet inconnu" });
    const r = await used.set(c, String(Date.now()), { onlyIfNew: true });
    if (!r.modified) return J({ ok: false, reason: "Déjà utilisé", ...tk, at: Number(await used.get(c)) });
    return J({ ok: true, ...tk });
  }
  return J({ error: "Accès refusé" }, 401);
};
