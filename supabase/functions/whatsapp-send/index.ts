import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function safeParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    // 1) Exige usuário autenticado (o JWT vem do supabase.functions.invoke)
    const authHeader = req.headers.get("Authorization") ?? "";
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } }
    );
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return json({ ok: false, error: "unauthorized" }, 401);

    // 2) Valida entrada
    const { number, text } = await req.json();
    if (!number || !text) return json({ ok: false, error: "number and text are required" }, 400);

    // 3) Lê os secrets da Evolution (configurados no projeto, nunca no frontend)
    const evoUrl = Deno.env.get("EVOLUTION_API_URL");
    const evoKey = Deno.env.get("EVOLUTION_API_KEY");
    const evoInstance = Deno.env.get("EVOLUTION_INSTANCE");
    if (!evoUrl || !evoKey || !evoInstance) {
      return json({ ok: false, error: "Evolution secrets não configurados (EVOLUTION_API_URL / EVOLUTION_API_KEY / EVOLUTION_INSTANCE)" }, 500);
    }

    // 4) Chama a Evolution API (v2: POST /message/sendText/{instance})
    const endpoint = `${evoUrl.replace(/\/+$/, "")}/message/sendText/${evoInstance}`;
    const resp = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: evoKey },
      body: JSON.stringify({ number, text }),
    });

    const raw = await resp.text();
    if (!resp.ok) {
      return json({ ok: false, error: `Evolution HTTP ${resp.status}`, detail: safeParse(raw) }, 200);
    }
    return json({ ok: true, detail: safeParse(raw) }, 200);
  } catch (e) {
    return json({ ok: false, error: String((e as Error)?.message ?? e) }, 500);
  }
});
