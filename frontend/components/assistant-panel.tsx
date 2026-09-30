"use client";

import { useEffect, useRef, useState } from "react";
import { MessageCircle, Send, X, Wrench } from "lucide-react";
import { assistant } from "@/lib/api";
import type { AssistantTurn, AssistantAnswer } from "@/lib/api";

const EXAMPLES = [
  "Which Konkan region has the most high-risk mangrove?",
  "Why is the risk high around 19.24°N, 73.02°E?",
  "What replaced the mangrove lost in the Sundarbans?",
  "सिंधुदुर्गमध्ये पुनर्स्थापनेसाठी सर्वात चांगली जागा कोणती?",
];

const TOOL_LABEL: Record<string, string> = {
  list_regions: "regions", belt_details: "belt summary", pixel_report: "pixel", zone_report: "zone report",
  restoration_sites: "restoration sites", live_alerts: "live alerts", sentinel_check: "Sentinel-2 check",
};

type Shown = AssistantTurn & { calls?: AssistantAnswer["tool_calls"] };

/** "Ask the data": a Claude-backed assistant that answers from this site's own data. Hidden when not configured. */
export default function AssistantPanel() {
  const [enabled, setEnabled] = useState(false);
  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState<Shown[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    assistant.status().then((s) => setEnabled(s.enabled)).catch(() => setEnabled(false));
  }, []);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [turns, busy]);

  if (!enabled) return null;

  async function ask(q: string) {
    const question = q.trim();
    if (!question || busy) return;
    const history: Shown[] = [...turns, { role: "user", content: question }];
    setTurns(history);
    setText("");
    setBusy(true);
    setError(null);
    try {
      const r = await assistant.chat(history.slice(-12).map(({ role, content }) => ({ role, content })));
      setTurns([...history, { role: "assistant", content: r.answer, calls: r.tool_calls }]);
    } catch (e) {
      setError((e as Error).message);
      setTurns(turns);            // drop the unanswered question so it can be re-asked
      setText(question);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed bottom-5 right-5 z-[1000] print:hidden">
      {open ? (
        <div className="w-[min(420px,calc(100vw-2.5rem))] h-[min(600px,calc(100vh-7rem))] bg-white border border-border rounded-2xl shadow-card-hover flex flex-col">
          <div className="flex items-center justify-between px-4 py-3 border-b border-border">
            <div>
              <p className="font-semibold text-foreground text-sm">Ask the data</p>
              <p className="text-[11px] text-muted">Answers come from this site&apos;s maps, models and alerts (Claude)</p>
            </div>
            <button onClick={() => setOpen(false)} className="text-muted hover:text-foreground" aria-label="Close assistant">
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3 text-sm">
            {turns.length === 0 && (
              <div className="space-y-2">
                <p className="text-muted text-xs">Try one of these (English, मराठी or हिंदी):</p>
                {EXAMPLES.map((q) => (
                  <button key={q} onClick={() => ask(q)}
                          className="block w-full text-left text-xs border border-border rounded-lg px-3 py-2 hover:bg-gray-50">
                    {q}
                  </button>
                ))}
              </div>
            )}
            {turns.map((t, i) => (
              <div key={i} className={t.role === "user" ? "flex justify-end" : ""}>
                <div className={`max-w-[90%] rounded-xl px-3 py-2 whitespace-pre-wrap leading-relaxed ${
                  t.role === "user" ? "bg-accent text-white" : "bg-gray-50 border border-border text-foreground"}`}>
                  {t.content}
                  {t.calls && t.calls.length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-2">
                      {t.calls.map((c, j) => (
                        <span key={j} className="inline-flex items-center gap-1 text-[10px] text-muted bg-white border border-border rounded-full px-2 py-0.5">
                          <Wrench className="w-2.5 h-2.5" /> {TOOL_LABEL[c.name] ?? c.name}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))}
            {busy && <p className="text-xs text-muted flex items-center gap-2"><span className="w-2 h-2 rounded-full bg-accent animate-pulse" /> Looking it up…</p>}
            {error && <p className="text-xs text-danger">{error}</p>}
            <div ref={endRef} />
          </div>

          <form className="flex items-center gap-2 p-3 border-t border-border"
                onSubmit={(e) => { e.preventDefault(); ask(text); }}>
            <input
              value={text} onChange={(e) => setText(e.target.value)} maxLength={1000}
              placeholder="Ask about any mapped region…"
              className="flex-1 border border-border rounded-lg px-3 py-2 text-sm"
              aria-label="Your question"
            />
            <button type="submit" disabled={busy || !text.trim()} className="btn-primary px-3 disabled:opacity-50" aria-label="Send">
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>
      ) : (
        <button onClick={() => setOpen(true)} className="btn-primary rounded-full shadow-card-hover flex items-center gap-2 px-4 py-3">
          <MessageCircle className="w-4 h-4" /> Ask the data
        </button>
      )}
    </div>
  );
}
