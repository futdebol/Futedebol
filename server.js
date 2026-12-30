// Servidor do FutDebol online: sem dependências (Node 18+). Uso: node server.js
const http = require("http"), fs = require("fs"), path = require("path"), os = require("os");
const PORTA = process.env.PORT || 3000;
const salas = new Map();   // código -> { ver, estado, vagas: {A:{id,res}, B:{id,res}}, uso }

function sala(codigo) {
  if (!salas.has(codigo)) {
    if (salas.size >= 200) return null;
    salas.set(codigo, { ver: 0, estado: null, vagas: { A: null, B: null }, uso: Date.now() });
  }
  const s = salas.get(codigo);
  s.uso = Date.now();
  return s;
}
const enviar = (res, dados) => res.write("data: " + JSON.stringify(dados) + "\n\n");
const todos = s => ["A", "B"].map(t => s.vagas[t]).filter(v => v && v.res);
const presenca = s => todos(s).forEach(v => enviar(v.res, { tipo: "presenca", jogadores: todos(s).length }));
const valido = x => /^[a-z0-9]{4,24}$/.test(x || "");
const responder = (res, cod, obj) => {
  res.writeHead(cod, { "Content-Type": "application/json" });
  res.end(JSON.stringify(obj));
};

function eventos(req, res, url) {
  const codigo = url.searchParams.get("sala"), id = url.searchParams.get("id");
  const s = valido(codigo) && valido(id) && sala(codigo);
  if (!s) return responder(res, 400, { erro: "sala inválida" });
  // Mesmo aparelho volta para a mesma vaga; senão ocupa uma livre
  const time = ["A", "B"].find(t => s.vagas[t] && s.vagas[t].id === id)
            || ["A", "B"].find(t => !s.vagas[t])
            || ["A", "B"].find(t => !s.vagas[t].res);
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", "X-Accel-Buffering": "no" });
  if (!time) { enviar(res, { tipo: "cheia" }); return res.end(); }
  if (s.vagas[time] && s.vagas[time].res) s.vagas[time].res.end();
  s.vagas[time] = { id, res };
  enviar(res, { tipo: "bemvindo", time, ver: s.ver, estado: s.estado });
  presenca(s);
  req.on("close", () => {
    if (s.vagas[time] && s.vagas[time].res === res) { s.vagas[time].res = null; presenca(s); }
  });
}

function receber(req, res) {
  let corpo = "";
  req.on("data", d => { corpo += d; if (corpo.length > 1e5) req.destroy(); });
  req.on("end", () => {
    let m;
    try { m = JSON.parse(corpo); } catch (_) { return responder(res, 400, {}); }
    const s = m && valido(m.sala) && salas.get(m.sala);
    const eu = s && ["A", "B"].find(t => s.vagas[t] && s.vagas[t].id === m.id);
    if (!eu || !m.estado) return responder(res, 403, {});
    // Versão antiga: devolve o estado oficial para o aparelho se corrigir
    if (m.ver !== s.ver) return responder(res, 409, { ver: s.ver, estado: s.estado });
    s.ver++; s.estado = m.estado; s.uso = Date.now();
    const outro = s.vagas[eu === "A" ? "B" : "A"];
    if (outro && outro.res) enviar(outro.res, { tipo: "estado", ver: s.ver, estado: s.estado });
    responder(res, 200, { ver: s.ver });
  });
}

http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  if (url.pathname === "/eventos") return eventos(req, res, url);
  if (url.pathname === "/estado" && req.method === "POST") return receber(req, res);
  if (url.pathname === "/") {
    return fs.readFile(path.join(__dirname, "index.html"), (e, html) => {
      if (e) return responder(res, 500, { erro: "index.html não encontrado" });
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" });
      res.end(html);
    });
  }
  responder(res, 404, {});
}).listen(PORTA, () => {
  console.log("FutDebol online em http://localhost:" + PORTA);
  for (const r of Object.values(os.networkInterfaces()).flat())
    if (r.family === "IPv4" && !r.internal) console.log("Na mesma rede Wi-Fi: http://" + r.address + ":" + PORTA);
});

// Mantém as conexões vivas e apaga salas paradas há 6 horas
setInterval(() => {
  for (const [c, s] of salas) {
    todos(s).forEach(v => v.res.write(": ping\n\n"));
    if (todos(s).length) s.uso = Date.now();
    else if (Date.now() - s.uso > 6 * 3600e3) salas.delete(c);
  }
}, 20000);
