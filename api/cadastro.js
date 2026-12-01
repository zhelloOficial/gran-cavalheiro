// Cadastro do site -> Venda Perfeita (POST /api/site/cadastro).
// A chave do VP mora só aqui (env VP_AGENDA_KEY), nunca no navegador.
// O VP pede o IP de quem preencheu (x-visitante-ip) pra limitar por pessoa.

const VP_URL = (process.env.VP_API_URL || "https://vendaperfeita.com").replace(/\/+$/, "");
const FALHA = "Não deu pra concluir o cadastro agora. Fale com a gente pelo WhatsApp.";

function visitorIp(req) {
  const fwd = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  return fwd || String(req.headers["x-real-ip"] || "").trim();
}

function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return false;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

const text = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ ok: false, error: "Método não permitido" });
  }
  if (!sameOrigin(req)) return res.status(403).json({ ok: false, error: "Origem não permitida" });

  const body = req.body && typeof req.body === "object" ? req.body : {};
  // Isca: robô preenche o campo escondido. Finge que deu certo e não manda nada.
  if (text(body.empresa, 200)) return res.status(200).json({ ok: true });

  const payload = {
    nome: text(body.nome, 120),
    telefone: text(body.telefone, 40),
    email: text(body.email, 254) || null,
    nascimento: text(body.nascimento, 20) || null,
    comoConheceu: text(body.comoConheceu, 60) || null,
    // Serviço, barbeiro, dia e hora escolhidos: vão pras observações do lead no VP.
    respostas: Array.isArray(body.respostas)
      ? body.respostas
          .slice(0, 8)
          .map((r) => ({ pergunta: text(r && r.pergunta, 120), resposta: text(r && r.resposta, 300) }))
          .filter((r) => r.pergunta && r.resposta)
      : null,
    origem: body.origem && typeof body.origem === "object"
      ? {
          utm_source: text(body.origem.utm_source, 300) || null,
          utm_medium: text(body.origem.utm_medium, 300) || null,
          utm_campaign: text(body.origem.utm_campaign, 300) || null,
          referrer: text(body.origem.referrer, 1000) || null,
        }
      : null,
  };

  if (!payload.nome || !payload.telefone) return res.status(400).json({ ok: false, error: "Preencha nome e WhatsApp." });

  // O e-mail é o caminho principal; o VP é cópia interna e não segura o pedido.
  const [email] = await Promise.all([sendEmail(payload), saveVp(payload, req)]);
  if (email) return res.status(200).json({ ok: true });
  return res.status(502).json({ ok: false, error: FALHA });
};

const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// Quem recebe os pedidos (uso interno). Sai do domínio da Zhello; enquanto o Resend não
// verificar o domínio, cai no remetente de teste, que só entrega na dona da conta.
const ENVIO = [
  { from: "Gran Cavalheiro <agendamento@zhello.com.br>", to: ["Business.sowers@gmail.com", "eo258984@gmail.com"] },
  { from: "Gran Cavalheiro <onboarding@resend.dev>", to: ["zhelloone@gmail.com"] },
];

// Pedido de agendamento por e-mail (Resend). A chave fica só na env.
async function sendEmail(p) {
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    console.error("[cadastro] RESEND_API_KEY não configurada");
    return false;
  }
  const rows = [["Nome", p.nome], ["WhatsApp", p.telefone], ["E-mail", p.email], ["Aniversário", p.nascimento]]
    .concat((p.respostas || []).map((r) => [r.pergunta, r.resposta]))
    .filter((r) => r[1]);
  const wa = "https://wa.me/" + p.telefone.replace(/\D/g, "").replace(/^(?!55)/, "55");
  const html =
    '<div style="font-family:Arial,sans-serif;font-size:15px;color:#111">' +
    "<h2 style=\"margin:0 0 16px\">Novo agendamento pelo site</h2>" +
    '<table cellpadding="6" style="border-collapse:collapse">' +
    rows.map((r) => `<tr><td style="color:#666">${esc(r[0])}</td><td><b>${esc(r[1])}</b></td></tr>`).join("") +
    "</table>" +
    `<p style="margin-top:20px"><a href="${esc(wa)}">Responder no WhatsApp</a></p>` +
    "<p style=\"color:#666\">Confira o horário no Cash Barber e confirme com o cliente.</p></div>";
  const quando = (p.respostas || []).filter((r) => r.pergunta === "Dia" || r.pergunta === "Horário").map((r) => r.resposta).join(", ");
  for (const envio of ENVIO) {
    try {
      const r = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
        body: JSON.stringify({
          from: envio.from,
          to: envio.to,
          reply_to: p.email || undefined,
          subject: `Agendamento: ${p.nome}${quando ? " (" + quando + ")" : ""}`,
          html,
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (r.ok) return true;
      console.error("[cadastro] Resend recusou:", envio.from, r.status, await r.text().catch(() => ""));
    } catch (err) {
      console.error("[cadastro] Resend fora do ar:", err && err.message);
    }
  }
  return false;
}

async function saveVp(payload, req) {
  const key = process.env.VP_AGENDA_KEY;
  if (!key) return false;
  try {
    const vp = await fetch(`${VP_URL}/api/site/cadastro`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${key}`,
        "x-visitante-ip": visitorIp(req),
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10000),
    });
    const data = await vp.json().catch(() => ({}));
    if (vp.ok && data.success) return true;
    console.error("[cadastro] VP recusou:", vp.status, data.code, data.detalhe);
  } catch (err) {
    console.error("[cadastro] VP fora do ar:", err && err.message);
  }
  return false;
}
