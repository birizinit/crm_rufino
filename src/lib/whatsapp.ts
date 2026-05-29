import { supabase, Lead } from "@/lib/supabase";

// Normaliza um telefone BR para o formato que a Evolution espera (apenas dígitos, com DDI 55).
// Retorna null se não houver dígitos suficientes para ser um número válido.
export function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let p = raw.replace(/\D/g, "");
  if (!p) return null;
  if (!p.startsWith("55")) p = "55" + p;
  // 55 + DDD (2) + número (8 ou 9 dígitos) => 12 ou 13 dígitos
  if (p.length < 12 || p.length > 13) return null;
  return p;
}

type TemplateVars = Pick<Lead, "nome" | "empresa" | "cidade" | "uf">;

// Substitui variáveis {{nome}}, {{primeiro_nome}}, {{empresa}}/{{escola}}, {{cidade}}, {{uf}}.
export function renderTemplate(tpl: string, lead: TemplateVars): string {
  const first = (lead.nome || "").trim().split(/\s+/)[0] || "";
  return tpl
    .replace(/\{\{\s*primeiro_nome\s*\}\}/gi, first)
    .replace(/\{\{\s*nome\s*\}\}/gi, lead.nome || "")
    .replace(/\{\{\s*empresa\s*\}\}/gi, lead.empresa || "")
    .replace(/\{\{\s*escola\s*\}\}/gi, lead.empresa || "")
    .replace(/\{\{\s*cidade\s*\}\}/gi, lead.cidade || "")
    .replace(/\{\{\s*uf\s*\}\}/gi, lead.uf || "");
}

export const TEMPLATE_VARS = [
  { token: "{{primeiro_nome}}", label: "Primeiro nome" },
  { token: "{{nome}}", label: "Nome completo" },
  { token: "{{empresa}}", label: "Instituição" },
  { token: "{{cidade}}", label: "Cidade" },
  { token: "{{uf}}", label: "UF" },
];

// Envia uma mensagem via edge function whatsapp-send (que fala com a Evolution API).
// A API key da Evolution fica como secret na edge function, nunca no frontend.
export async function sendWhatsAppViaEvolution(
  number: string,
  text: string
): Promise<{ ok: boolean; error?: string }> {
  const { data, error } = await supabase.functions.invoke("whatsapp-send", {
    body: { number, text },
  });
  if (error) return { ok: false, error: error.message };
  if (!data?.ok) {
    const detail =
      data?.detail && typeof data.detail !== "string"
        ? JSON.stringify(data.detail)
        : data?.detail;
    return { ok: false, error: data?.error ? `${data.error}${detail ? `: ${detail}` : ""}` : "Falha desconhecida no envio" };
  }
  return { ok: true };
}
