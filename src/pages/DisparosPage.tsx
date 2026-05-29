import { useEffect, useMemo, useRef, useState } from "react";
import { supabase, Lead, LeadProduct } from "@/lib/supabase";
import { useAuth } from "@/contexts/AuthContext";
import {
  normalizePhone,
  renderTemplate,
  sendWhatsAppViaEvolution,
  TEMPLATE_VARS,
} from "@/lib/whatsapp";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import {
  Send, Loader2, Users, MessageSquare, Plus, X, Play, Pause,
  Square, CheckCircle2, AlertCircle, Clock, Save, Trash2, FileText, Filter,
} from "lucide-react";

// ─── Constantes ────────────────────────────────────────────────────────────────

const STATUS_OPTIONS = [
  { value: "novo", label: "Novo" },
  { value: "em_contato", label: "Em Contato" },
  { value: "qualificado", label: "Qualificado" },
  { value: "fechado", label: "Fechado" },
  { value: "perdido", label: "Perdido" },
];

const PRODUCTS = [
  { value: "eduinfo", label: "EduInfo" },
  { value: "gennera", label: "Gennera" },
  { value: "ecoclear", label: "EcoClear" },
  { value: "vibeflow", label: "VibeFlow" },
];

const UF_LIST = ["AC","AL","AP","AM","BA","CE","DF","ES","GO","MA","MT","MS","MG","PA","PB","PR","PE","PI","RJ","RN","RS","RO","RR","SC","SP","SE","TO"];

const STATUS_LABEL: Record<string, string> =
  Object.fromEntries(STATUS_OPTIONS.map((s) => [s.value, s.label]));

const BUILTIN_TEMPLATES = [
  {
    id: "builtin-apresentacao",
    nome: "Apresentação",
    conteudo:
      "Olá, {{primeiro_nome}}! Tudo bem?\n\nAqui é o Rufino, da NAR ECO Soluções. Trabalhamos com soluções para instituições de ensino como a {{empresa}}.\n\nPosso te apresentar rapidamente como podemos ajudar?",
  },
  {
    id: "builtin-followup",
    nome: "Follow-up",
    conteudo:
      "Oi, {{primeiro_nome}}! Passando para retomar nosso contato sobre as soluções da NAR ECO para a {{empresa}}. Faz sentido conversarmos esta semana?",
  },
  {
    id: "builtin-demo",
    nome: "Convite para demonstração",
    conteudo:
      "Olá, {{primeiro_nome}}! Que tal uma demonstração rápida (15 min) de como a NAR ECO pode apoiar a {{empresa}}? Me diz um horário que funcione para você.",
  },
];

const INPUT = "h-10 rounded-xl bg-input/80 border border-border/60 text-sm text-foreground px-3 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500/40 transition-all w-full";
const SELECT = INPUT;

// ─── Tipos ──────────────────────────────────────────────────────────────────────

type Filters = { status: string; produto: string; uf: string; scoreMin: string };
const EMPTY_FILTERS: Filters = { status: "", produto: "", uf: "", scoreMin: "" };

type RecipientStatus = "pendente" | "enviado" | "falha";
type Recipient = { lead: Lead; phone: string; status: RecipientStatus; erro?: string };

type DbTemplate = { id: string; nome: string; conteudo: string };
type DbCampaign = {
  id: string;
  nome: string;
  mensagem: string;
  intervalo_seg: number;
  status: string;
  total: number;
  enviados: number;
  falhas: number;
  created_at: string;
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

function formatDate(iso: string) {
  return new Date(iso).toLocaleString("pt-BR", {
    day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit",
  });
}

function campaignStatusColor(status: string) {
  switch (status) {
    case "concluido": return "text-green-400 bg-green-400/10 border-green-400/25";
    case "enviando": return "text-blue-400 bg-blue-400/10 border-blue-400/25";
    case "cancelado": return "text-destructive bg-destructive/10 border-destructive/25";
    case "pausado": return "text-yellow-400 bg-yellow-400/10 border-yellow-400/25";
    default: return "text-muted-foreground bg-muted border-border";
  }
}

// ─── Componente ─────────────────────────────────────────────────────────────────

export default function DisparosPage() {
  const { user } = useAuth();

  const [leads, setLeads] = useState<Lead[]>([]);
  const [productsMap, setProductsMap] = useState<Record<string, string[]>>({});
  const [templates, setTemplates] = useState<DbTemplate[]>([]);
  const [campaigns, setCampaigns] = useState<DbCampaign[]>([]);
  const [loading, setLoading] = useState(true);

  const [view, setView] = useState<"home" | "new">("home");

  // Wizard
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [excludedIds, setExcludedIds] = useState<Set<string>>(new Set());
  const [showRecipients, setShowRecipients] = useState(false);
  const [mensagem, setMensagem] = useState("");
  const [selectedTemplateId, setSelectedTemplateId] = useState("");
  const [campaignNome, setCampaignNome] = useState("");
  const [intervaloSeg, setIntervaloSeg] = useState(20);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Templates modal
  const [showTemplates, setShowTemplates] = useState(false);

  // Envio
  const [sending, setSending] = useState(false);
  const [paused, setPaused] = useState(false);
  const [results, setResults] = useState<Recipient[]>([]);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [nextInSec, setNextInSec] = useState(0);
  const sendingRef = useRef(false);
  const pausedRef = useRef(false);
  const campaignIdRef = useRef<string | null>(null);

  // ── Data loading ──
  async function fetchAll() {
    setLoading(true);
    const { data: { user: authUser } } = await supabase.auth.getUser();
    if (!authUser) { setLoading(false); return; }

    const [leadsRes, prodsRes, tplRes, campRes] = await Promise.all([
      supabase.from("leads").select("*").eq("user_id", authUser.id).order("nome", { ascending: true }),
      supabase.from("lead_products").select("lead_id, produto"),
      supabase.from("whatsapp_templates").select("id, nome, conteudo").order("created_at", { ascending: false }),
      supabase.from("whatsapp_campaigns").select("id, nome, mensagem, intervalo_seg, status, total, enviados, falhas, created_at").order("created_at", { ascending: false }),
    ]);

    if (leadsRes.data) setLeads(leadsRes.data);
    if (prodsRes.data) {
      const map: Record<string, string[]> = {};
      (prodsRes.data as Pick<LeadProduct, "lead_id" | "produto">[]).forEach(({ lead_id, produto }) => {
        (map[lead_id] ||= []).push(produto);
      });
      setProductsMap(map);
    }
    if (tplRes.data) setTemplates(tplRes.data as DbTemplate[]);
    if (campRes.data) setCampaigns(campRes.data as DbCampaign[]);
    setLoading(false);
  }

  useEffect(() => { fetchAll(); }, []);

  // ── Segmentação ──
  const eligible = useMemo(() => {
    return leads.filter((l) => {
      if (filters.status && l.lead_status !== filters.status) return false;
      if (filters.produto && !(productsMap[l.id] ?? []).includes(filters.produto)) return false;
      if (filters.uf && l.uf !== filters.uf) return false;
      if (filters.scoreMin && (l.score_estrategico ?? 0) < Number(filters.scoreMin)) return false;
      return normalizePhone(l.telefone) !== null;
    });
  }, [leads, filters, productsMap]);

  const recipients = useMemo(
    () => eligible.filter((l) => !excludedIds.has(l.id)),
    [eligible, excludedIds]
  );

  const totalSemTelefone = useMemo(() => {
    return leads.filter((l) => {
      if (filters.status && l.lead_status !== filters.status) return false;
      if (filters.produto && !(productsMap[l.id] ?? []).includes(filters.produto)) return false;
      if (filters.uf && l.uf !== filters.uf) return false;
      if (filters.scoreMin && (l.score_estrategico ?? 0) < Number(filters.scoreMin)) return false;
      return normalizePhone(l.telefone) === null;
    }).length;
  }, [leads, filters, productsMap]);

  const estMinutes = Math.round((recipients.length * intervaloSeg) / 60);

  // ── Templates ──
  function applyTemplate(id: string) {
    setSelectedTemplateId(id);
    const all = [...BUILTIN_TEMPLATES, ...templates];
    const tpl = all.find((t) => t.id === id);
    if (tpl) setMensagem(tpl.conteudo);
  }

  function insertVar(token: string) {
    const el = textareaRef.current;
    if (!el) { setMensagem((m) => m + token); return; }
    const start = el.selectionStart;
    const end = el.selectionEnd;
    setMensagem((m) => m.slice(0, start) + token + m.slice(end));
    requestAnimationFrame(() => {
      el.focus();
      el.selectionStart = el.selectionEnd = start + token.length;
    });
  }

  async function saveTemplate() {
    if (!mensagem.trim()) { toast.error("Escreva a mensagem antes de salvar."); return; }
    const nome = window.prompt("Nome do modelo:");
    if (!nome?.trim()) return;
    const { data, error } = await supabase
      .from("whatsapp_templates")
      .insert({ nome: nome.trim(), conteudo: mensagem, user_id: user?.id })
      .select("id, nome, conteudo")
      .single();
    if (error) { toast.error("Erro ao salvar modelo: " + error.message); return; }
    setTemplates((t) => [data as DbTemplate, ...t]);
    setSelectedTemplateId((data as DbTemplate).id);
    toast.success("Modelo salvo.");
  }

  async function deleteTemplate(id: string) {
    const { error } = await supabase.from("whatsapp_templates").delete().eq("id", id);
    if (error) { toast.error("Erro ao excluir: " + error.message); return; }
    setTemplates((t) => t.filter((x) => x.id !== id));
    toast.success("Modelo excluído.");
  }

  // ── Envio ──
  function interruptibleSleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const start = Date.now();
      setNextInSec(Math.ceil(ms / 1000));
      const tick = () => {
        if (!sendingRef.current) return resolve();
        const elapsed = Date.now() - start;
        if (elapsed >= ms) { setNextInSec(0); return resolve(); }
        setNextInSec(Math.ceil((ms - elapsed) / 1000));
        setTimeout(tick, 250);
      };
      setTimeout(tick, 250);
    });
  }

  async function waitWhilePaused() {
    while (pausedRef.current && sendingRef.current) {
      await new Promise((r) => setTimeout(r, 300));
    }
  }

  async function startCampaign() {
    if (recipients.length === 0) { toast.error("Nenhum destinatário com telefone válido."); return; }
    if (!mensagem.trim()) { toast.error("Escreva a mensagem do disparo."); return; }

    const queue: Recipient[] = recipients.map((l) => ({
      lead: l,
      phone: normalizePhone(l.telefone)!,
      status: "pendente" as RecipientStatus,
    }));

    setResults(queue);
    setCurrentIdx(0);
    setPaused(false);
    pausedRef.current = false;
    setSending(true);
    sendingRef.current = true;

    // Cria registro da campanha
    const { data: campRow } = await supabase
      .from("whatsapp_campaigns")
      .insert({
        nome: campaignNome.trim() || `Disparo ${formatDate(new Date().toISOString())}`,
        mensagem,
        intervalo_seg: intervaloSeg,
        status: "enviando",
        total: queue.length,
        enviados: 0,
        falhas: 0,
        recipients: queue.map((r) => ({ lead_id: r.lead.id, nome: r.lead.nome, telefone: r.phone, status: "pendente" })),
        user_id: user?.id,
      })
      .select("id")
      .single();
    campaignIdRef.current = (campRow as { id: string } | null)?.id ?? null;

    let enviados = 0;
    let falhas = 0;

    for (let i = 0; i < queue.length; i++) {
      if (!sendingRef.current) break;
      await waitWhilePaused();
      if (!sendingRef.current) break;

      setCurrentIdx(i);
      const r = queue[i];
      const text = renderTemplate(mensagem, r.lead);
      const res = await sendWhatsAppViaEvolution(r.phone, text);

      if (res.ok) {
        enviados++;
        setResults((prev) => prev.map((x, idx) => idx === i ? { ...x, status: "enviado" } : x));
        // Registra interação no lead (não bloqueia o fluxo se falhar)
        try {
          await supabase.from("activities").insert({
            lead_id: r.lead.id,
            user_id: user?.id,
            tipo: "whatsapp",
            descricao: `Disparo em massa: ${campaignNome.trim() || "sem nome"}`,
          });
          await supabase.from("leads").update({ ultimo_contato_at: new Date().toISOString() }).eq("id", r.lead.id);
        } catch { /* ignore */ }
      } else {
        falhas++;
        setResults((prev) => prev.map((x, idx) => idx === i ? { ...x, status: "falha", erro: res.error } : x));
      }

      // Intervalo até o próximo (não espera após o último)
      if (i < queue.length - 1 && sendingRef.current) {
        await interruptibleSleep(intervaloSeg * 1000);
      }
    }

    const finalStatus = sendingRef.current ? "concluido" : "cancelado";
    sendingRef.current = false;
    setSending(false);
    setNextInSec(0);

    if (campaignIdRef.current) {
      await supabase.from("whatsapp_campaigns").update({
        status: finalStatus,
        enviados,
        falhas,
        finished_at: new Date().toISOString(),
      }).eq("id", campaignIdRef.current);
    }

    toast[finalStatus === "concluido" ? "success" : "message"](
      `Disparo ${finalStatus === "concluido" ? "concluído" : "interrompido"}: ${enviados} enviado(s), ${falhas} falha(s).`
    );
    fetchAll();
  }

  function togglePause() {
    pausedRef.current = !pausedRef.current;
    setPaused(pausedRef.current);
  }

  function stopCampaign() {
    sendingRef.current = false;
    pausedRef.current = false;
    setPaused(false);
  }

  function resetWizard() {
    setFilters(EMPTY_FILTERS);
    setExcludedIds(new Set());
    setMensagem("");
    setSelectedTemplateId("");
    setCampaignNome("");
    setIntervaloSeg(20);
    setResults([]);
    setShowRecipients(false);
  }

  // ── Contadores de envio ──
  const enviadosCount = results.filter((r) => r.status === "enviado").length;
  const falhasCount = results.filter((r) => r.status === "falha").length;
  const doneCount = enviadosCount + falhasCount;
  const progressPct = results.length ? Math.round((doneCount / results.length) * 100) : 0;
  const finished = results.length > 0 && !sending;

  // ─────────────────────────────────────────────────────────────────────────────
  // RENDER
  // ─────────────────────────────────────────────────────────────────────────────

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  // ── Tela de envio em andamento / resultado ──
  if (sending || finished) {
    return (
      <div className="flex-1 p-8 max-w-3xl mx-auto">
        <div className="mb-6">
          <h1 className="text-2xl font-semibold text-foreground tracking-tight">
            {sending ? "Disparo em andamento" : "Disparo finalizado"}
          </h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            {campaignNome || "Sem nome"} · {results.length} destinatário(s)
          </p>
        </div>

        {/* Progresso */}
        <div className="bg-card border border-border rounded-2xl p-6 mb-5">
          <div className="flex items-center justify-between mb-3">
            <div className="flex gap-5">
              <span className="text-sm text-green-400 font-medium flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" /> {enviadosCount} enviados
              </span>
              <span className="text-sm text-destructive font-medium flex items-center gap-1.5">
                <AlertCircle className="w-4 h-4" /> {falhasCount} falhas
              </span>
              <span className="text-sm text-muted-foreground font-medium">
                {doneCount}/{results.length}
              </span>
            </div>
            {sending && nextInSec > 0 && !paused && (
              <span className="text-xs text-muted-foreground flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5" /> próximo em {nextInSec}s
              </span>
            )}
            {paused && <span className="text-xs text-yellow-400 font-medium">Pausado</span>}
          </div>

          <div className="h-2 rounded-full bg-secondary overflow-hidden">
            <div className="h-full bg-emerald-500 transition-all duration-300" style={{ width: `${progressPct}%` }} />
          </div>

          {sending && (
            <div className="flex gap-2 mt-5">
              <Button onClick={togglePause} variant="outline" className="h-9 rounded-xl gap-2">
                {paused ? <><Play className="w-4 h-4" /> Retomar</> : <><Pause className="w-4 h-4" /> Pausar</>}
              </Button>
              <Button onClick={stopCampaign} variant="destructive" className="h-9 rounded-xl gap-2">
                <Square className="w-4 h-4" /> Parar
              </Button>
            </div>
          )}

          {finished && (
            <div className="flex gap-2 mt-5">
              <Button onClick={() => { resetWizard(); setView("home"); }} className="h-9 rounded-xl bg-primary gap-2">
                Voltar para gestão
              </Button>
            </div>
          )}
        </div>

        {/* Lista de destinatários */}
        <div className="bg-card border border-border rounded-2xl overflow-hidden">
          <div className="px-5 py-3 border-b border-border/60">
            <h2 className="text-sm font-semibold text-foreground">Destinatários</h2>
          </div>
          <div className="max-h-[420px] overflow-y-auto divide-y divide-border/50">
            {results.map((r, idx) => (
              <div key={r.lead.id} className={`flex items-center gap-3 px-5 py-3 ${sending && idx === currentIdx ? "bg-emerald-500/5" : ""}`}>
                <div className="w-6 flex justify-center shrink-0">
                  {r.status === "enviado" && <CheckCircle2 className="w-4 h-4 text-green-400" />}
                  {r.status === "falha" && <AlertCircle className="w-4 h-4 text-destructive" />}
                  {r.status === "pendente" && (sending && idx === currentIdx
                    ? <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
                    : <Clock className="w-3.5 h-3.5 text-muted-foreground/50" />)}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-foreground truncate">{r.lead.nome || r.lead.empresa || "—"}</p>
                  <p className="text-[11px] text-muted-foreground truncate">
                    {r.phone}{r.erro ? ` · ${r.erro}` : ""}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // ── Wizard de novo disparo ──
  if (view === "new") {
    return (
      <div className="flex-1 p-8 max-w-3xl mx-auto">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="text-2xl font-semibold text-foreground tracking-tight">Novo Disparo</h1>
            <p className="text-sm text-muted-foreground mt-0.5">Segmente, escreva a mensagem e dispare com intervalo.</p>
          </div>
          <Button variant="ghost" onClick={() => { resetWizard(); setView("home"); }} className="h-9 rounded-xl gap-2 text-muted-foreground">
            <X className="w-4 h-4" /> Cancelar
          </Button>
        </div>

        <div className="flex flex-col gap-5">
          {/* 1. Segmentação */}
          <section className="bg-card border border-border rounded-2xl p-6">
            <div className="flex items-center gap-2 mb-4">
              <Filter className="w-4 h-4 text-emerald-400" />
              <h2 className="text-sm font-semibold text-foreground">1 · Para quem enviar</h2>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div className="flex flex-col gap-1.5">
                <label className="text-xs text-muted-foreground">Status</label>
                <select value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })} className={SELECT}>
                  <option value="">Todos</option>
                  {STATUS_OPTIONS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                </select>
              </div>
              <div className="flex flex-col gap-1.5">
                <label className="text-xs text-muted-foreground">Produto</label>
                <select value={filters.produto} onChange={(e) => setFilters({ ...filters, produto: e.target.value })} className={SELECT}>
                  <option value="">Todos</option>
                  {PRODUCTS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
                </select>
              </div>
              <div className="flex flex-col gap-1.5">
                <label className="text-xs text-muted-foreground">UF</label>
                <select value={filters.uf} onChange={(e) => setFilters({ ...filters, uf: e.target.value })} className={SELECT}>
                  <option value="">Todas</option>
                  {UF_LIST.map((uf) => <option key={uf} value={uf}>{uf}</option>)}
                </select>
              </div>
              <div className="flex flex-col gap-1.5">
                <label className="text-xs text-muted-foreground">Score ≥</label>
                <input type="number" min="0" max="100" value={filters.scoreMin}
                  onChange={(e) => setFilters({ ...filters, scoreMin: e.target.value })} placeholder="0" className={INPUT} />
              </div>
            </div>

            <div className="mt-4 flex items-center gap-3 flex-wrap">
              <span className="text-sm font-medium text-foreground flex items-center gap-2">
                <Users className="w-4 h-4 text-emerald-400" />
                {recipients.length} destinatário(s) selecionado(s)
              </span>
              {totalSemTelefone > 0 && (
                <span className="text-xs text-yellow-400/90">
                  {totalSemTelefone} ignorado(s) por falta de telefone válido
                </span>
              )}
              {eligible.length > 0 && (
                <button onClick={() => setShowRecipients((v) => !v)} className="text-xs text-muted-foreground hover:text-foreground underline ml-auto">
                  {showRecipients ? "Ocultar lista" : "Ver / refinar lista"}
                </button>
              )}
            </div>

            {showRecipients && (
              <div className="mt-3 border border-border/60 rounded-xl max-h-64 overflow-y-auto divide-y divide-border/40">
                {eligible.length === 0 ? (
                  <p className="text-xs text-muted-foreground px-4 py-6 text-center">Nenhum lead com telefone válido para esse filtro.</p>
                ) : eligible.map((l) => {
                  const checked = !excludedIds.has(l.id);
                  return (
                    <label key={l.id} className="flex items-center gap-3 px-4 py-2.5 cursor-pointer hover:bg-accent/30">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => setExcludedIds((prev) => {
                          const next = new Set(prev);
                          if (next.has(l.id)) next.delete(l.id); else next.add(l.id);
                          return next;
                        })}
                        className="accent-emerald-500 w-4 h-4"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm text-foreground truncate">{l.nome || l.empresa || "—"}</p>
                        <p className="text-[11px] text-muted-foreground truncate">{normalizePhone(l.telefone)} · {STATUS_LABEL[l.lead_status] || l.lead_status}</p>
                      </div>
                    </label>
                  );
                })}
              </div>
            )}
          </section>

          {/* 2. Mensagem */}
          <section className="bg-card border border-border rounded-2xl p-6">
            <div className="flex items-center gap-2 mb-4">
              <MessageSquare className="w-4 h-4 text-emerald-400" />
              <h2 className="text-sm font-semibold text-foreground">2 · Mensagem</h2>
            </div>

            <div className="flex flex-col gap-3">
              <select value={selectedTemplateId} onChange={(e) => applyTemplate(e.target.value)} className={SELECT}>
                <option value="">— Escolher um modelo —</option>
                <optgroup label="Modelos prontos">
                  {BUILTIN_TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}
                </optgroup>
                {templates.length > 0 && (
                  <optgroup label="Meus modelos">
                    {templates.map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}
                  </optgroup>
                )}
              </select>

              <div className="flex flex-wrap gap-1.5">
                {TEMPLATE_VARS.map((v) => (
                  <button key={v.token} type="button" onClick={() => insertVar(v.token)}
                    className="text-[11px] font-mono px-2 py-1 rounded-lg bg-emerald-500/10 text-emerald-300 border border-emerald-500/20 hover:bg-emerald-500/20 transition-colors">
                    {v.token}
                  </button>
                ))}
              </div>

              <textarea
                ref={textareaRef}
                value={mensagem}
                onChange={(e) => setMensagem(e.target.value)}
                rows={6}
                placeholder="Escreva a mensagem… use as variáveis acima para personalizar por lead."
                className="rounded-xl bg-input/80 border border-border/60 text-sm text-foreground p-3 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 resize-none"
              />

              <div className="flex items-center justify-between">
                <span className="text-[11px] text-muted-foreground">{mensagem.length} caracteres</span>
                <Button type="button" onClick={saveTemplate} variant="outline" size="sm" className="h-8 rounded-lg gap-1.5 text-xs">
                  <Save className="w-3.5 h-3.5" /> Salvar como modelo
                </Button>
              </div>

              {mensagem.trim() && recipients[0] && (
                <div className="rounded-xl bg-secondary/40 border border-border/50 p-3">
                  <p className="text-[10px] uppercase tracking-widest text-muted-foreground/60 mb-1.5">Prévia ({recipients[0].nome || recipients[0].empresa})</p>
                  <p className="text-sm text-foreground whitespace-pre-wrap">{renderTemplate(mensagem, recipients[0])}</p>
                </div>
              )}
            </div>
          </section>

          {/* 3. Configuração e disparo */}
          <section className="bg-card border border-border rounded-2xl p-6">
            <div className="flex items-center gap-2 mb-4">
              <Send className="w-4 h-4 text-emerald-400" />
              <h2 className="text-sm font-semibold text-foreground">3 · Disparo</h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-4">
              <div className="flex flex-col gap-1.5">
                <label className="text-xs text-muted-foreground">Nome do disparo</label>
                <input value={campaignNome} onChange={(e) => setCampaignNome(e.target.value)} placeholder="Ex: Campanha escolas SP" className={INPUT} />
              </div>
              <div className="flex flex-col gap-1.5">
                <label className="text-xs text-muted-foreground">Intervalo entre envios (segundos)</label>
                <input type="number" min="1" max="600" value={intervaloSeg}
                  onChange={(e) => setIntervaloSeg(Math.max(1, Number(e.target.value) || 1))} className={INPUT} />
              </div>
            </div>

            <div className="rounded-xl bg-secondary/30 border border-border/50 px-4 py-3 mb-4">
              <p className="text-sm text-foreground">
                {recipients.length} envio(s), 1 a cada {intervaloSeg}s
                {recipients.length > 1 && <span className="text-muted-foreground"> · tempo estimado ~{estMinutes < 1 ? "menos de 1" : estMinutes} min</span>}
              </p>
            </div>

            <Button
              onClick={startCampaign}
              disabled={recipients.length === 0 || !mensagem.trim()}
              className="w-full h-11 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white font-medium text-base gap-2 disabled:opacity-50"
            >
              <Send className="w-5 h-5" /> Iniciar disparo
            </Button>
          </section>
        </div>
      </div>
    );
  }

  // ── Home / gestão ──
  return (
    <div className="flex-1 p-8 max-w-5xl mx-auto">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-semibold text-foreground tracking-tight">Disparos WhatsApp</h1>
          <p className="text-sm text-muted-foreground mt-0.5">Envios em massa para seus leads via Evolution API.</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={() => setShowTemplates(true)} className="h-9 px-4 rounded-xl gap-2 text-sm">
            <FileText className="w-4 h-4" /> Modelos
          </Button>
          <Button onClick={() => { resetWizard(); setView("new"); }} className="h-9 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white gap-2 text-sm">
            <Plus className="w-4 h-4" /> Novo Disparo
          </Button>
        </div>
      </div>

      <div className="bg-card border border-border rounded-2xl overflow-hidden">
        <div className="px-5 py-3 border-b border-border/60">
          <h2 className="text-sm font-semibold text-foreground">Histórico de disparos</h2>
        </div>
        {campaigns.length === 0 ? (
          <div className="px-6 py-16 text-center">
            <MessageSquare className="w-8 h-8 text-muted-foreground/30 mx-auto mb-3" />
            <p className="text-sm text-muted-foreground">Nenhum disparo ainda.</p>
            <p className="text-xs text-muted-foreground/60 mt-1">Clique em "Novo Disparo" para começar.</p>
          </div>
        ) : (
          <div className="divide-y divide-border/50">
            {campaigns.map((c) => (
              <div key={c.id} className="flex items-center gap-4 px-5 py-4">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-foreground truncate">{c.nome}</p>
                  <p className="text-[11px] text-muted-foreground mt-0.5">{formatDate(c.created_at)} · {c.total} destinatário(s) · 1 a cada {c.intervalo_seg}s</p>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span className="text-xs text-green-400">{c.enviados} ok</span>
                  {c.falhas > 0 && <span className="text-xs text-destructive">{c.falhas} falha(s)</span>}
                  <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${campaignStatusColor(c.status)}`}>
                    {c.status}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Modal de modelos */}
      {showTemplates && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm px-4" onClick={() => setShowTemplates(false)}>
          <div className="w-full max-w-lg rounded-2xl border border-border bg-card p-6 max-h-[80vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-semibold text-foreground">Modelos de mensagem</h2>
              <button onClick={() => setShowTemplates(false)} className="text-muted-foreground hover:text-foreground"><X className="w-4 h-4" /></button>
            </div>

            <p className="text-[10px] uppercase tracking-widest text-muted-foreground/60 mb-2">Prontos</p>
            <div className="flex flex-col gap-2 mb-5">
              {BUILTIN_TEMPLATES.map((t) => (
                <div key={t.id} className="rounded-xl border border-border/60 bg-secondary/20 p-3">
                  <p className="text-sm font-medium text-foreground">{t.nome}</p>
                  <p className="text-xs text-muted-foreground mt-1 line-clamp-2 whitespace-pre-wrap">{t.conteudo}</p>
                </div>
              ))}
            </div>

            <p className="text-[10px] uppercase tracking-widest text-muted-foreground/60 mb-2">Meus modelos</p>
            {templates.length === 0 ? (
              <p className="text-xs text-muted-foreground py-3">Nenhum modelo salvo. Crie um no fluxo de novo disparo.</p>
            ) : (
              <div className="flex flex-col gap-2">
                {templates.map((t) => (
                  <div key={t.id} className="rounded-xl border border-border/60 bg-secondary/20 p-3 flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-foreground">{t.nome}</p>
                      <p className="text-xs text-muted-foreground mt-1 line-clamp-2 whitespace-pre-wrap">{t.conteudo}</p>
                    </div>
                    <button onClick={() => deleteTemplate(t.id)} className="text-muted-foreground/50 hover:text-destructive shrink-0">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
