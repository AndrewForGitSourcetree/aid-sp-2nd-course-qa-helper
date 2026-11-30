import { useEffect, useRef, useState, type FormEvent } from "react";

const suggestions = ["AI 서비스 기획이란 무엇인가요?", "문제 정의는 어떻게 시작하나요?", "AI 기능은 어떤 기준으로 고르나요?"];
type Message = { role: "user" | "assistant"; content: string; sources?: string[]; saved?: boolean };

export default function Home() {
  const [question, setQuestion] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => { bottomRef.current?.scrollIntoView({ block: "end" }); }, [messages, busy]);

  async function ask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = question.trim();
    if (!text || busy) return;
    setBusy(true);
    setError("");
    const history = messages.slice(-6).map(({ role, content }) => ({ role, content }));
    setMessages(current => [...current, { role: "user", content: text }, { role: "assistant", content: "" }]);
    try {
      const response = await fetch("/api/ai/ask", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ question: text, history }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(body.error || "AI 요청을 완료하지 못했어요. 다시 시도해 주세요.");
      }
      if (!response.body) throw new Error("AI 요청을 완료하지 못했어요. 다시 시도해 주세요.");
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let sources: string[] = [];
      let saved = false;
      const consume = (eventText: string) => {
        const data = eventText.split("\n").find(line => line.startsWith("data: "))?.slice(6);
        if (!data) return;
        const payload = JSON.parse(data) as { delta?: string; sources?: string[]; saved?: boolean; error?: string };
        if (payload.error) throw new Error(payload.error);
        if (payload.sources) sources = payload.sources;
        if (payload.saved === true) saved = true;
        if (payload.delta) setMessages(current => current.map((message, index) => index === current.length - 1 ? { ...message, content: message.content + payload.delta } : message));
      };
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split("\n\n");
        buffer = events.pop() ?? "";
        for (const item of events) consume(item);
      }
      if (buffer.trim()) consume(buffer);
      setMessages(current => current.map((message, index) => index === current.length - 1 ? { ...message, sources, saved } : message));
      setQuestion("");
    } catch (caught) {
      setMessages(current => current.filter((message, index) => !(index === current.length - 1 && message.role === "assistant" && !message.content)));
      setQuestion(text);
      setError(caught instanceof Error ? caught.message : "AI 요청을 완료하지 못했어요. 다시 시도해 주세요.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <a href="#main" className="sr-only z-50 bg-white p-3 text-[#161513] focus:not-sr-only focus:fixed focus:left-4 focus:top-4">본문으로 건너뛰기</a>
      <header className="h-[85px] border-b border-[#e9e7e4] bg-white">
        <div className="mx-auto flex h-full max-w-7xl items-center justify-between px-5 sm:px-8 lg:px-12">
          <p className="m-0 text-lg font-bold text-[#312d2a]">수업 도우미</p>
          <p className="m-0 text-sm text-[#4a4541]">인공지능서비스기획</p>
        </div>
      </header>
      <main id="main" className="min-h-[calc(100vh-85px)] bg-white text-[#161513]">
        <section className="bg-[#f1efed] px-5 py-10 sm:px-8 sm:py-12 lg:px-12">
          <div className="mx-auto grid max-w-7xl gap-8 md:grid-cols-[1.2fr_0.8fr] md:items-end">
            <div>
              <p className="mb-3 text-sm font-medium text-[#4a4541]">강의 자료에서 답을 찾아요</p>
              <h1 className="m-0 max-w-3xl text-balance font-display text-3xl font-normal leading-tight sm:text-4xl lg:text-[2.75rem]">수업에서 막힌 순간,<br />편하게 물어보세요.</h1>
              <div className="mt-6 h-1 w-10 bg-[#f0cc71]" aria-hidden="true" />
            </div>
            <div className="max-w-lg border-l border-[#d4cfca] pl-5 md:justify-self-end md:pl-6">
              <p className="m-0 text-base leading-7 text-[#312d2a]">1~3주차 수업 자료와 자주 묻는 질문을 바탕으로 개념을 설명해요.</p>
              <p className="mb-0 mt-2 text-sm leading-6 text-[#625c57]">첨부된 강의계획서와 수업 자료는 실습용 가상 자료예요.</p>
            </div>
          </div>
        </section>
        <section className="bg-[#fbf9f8] px-4 py-9 sm:px-8 sm:py-12 lg:px-12">
          <div className="mx-auto max-w-5xl">
            <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="m-0 text-xl font-extrabold leading-tight">질문하기</h2>
                <p className="mb-0 mt-1 text-sm leading-6 text-[#625c57]">AI가 자료를 확인해 답변하고, 근거가 된 쪽을 함께 보여드려요.</p>
              </div>
              <span className="text-sm text-[#625c57]">저장된 기록은 수업 운영자만 확인해요</span>
            </div>
            <section aria-label="수업 질문 대화" className="flex min-h-[450px] flex-col overflow-hidden rounded-lg border border-[#e4e1dd] bg-white sm:min-h-[480px]">
              <div className="flex items-center justify-between gap-4 border-b border-[#e9e7e4] bg-white px-5 py-4 sm:px-7">
                <div><h3 className="m-0 text-base font-bold">수업 도우미</h3><p className="mb-0 mt-1 text-xs leading-5 text-[#625c57]">강의 자료에 근거해 답해요</p></div>
                <span className="text-xs font-medium text-[#4a4541]">자료 기반 답변</span>
              </div>
              <div className="flex flex-1 flex-col gap-5 overflow-y-auto px-5 py-6 sm:px-8" aria-busy={busy}>
                {messages.length === 0 ? <div className="my-auto">
                  <h3 className="text-center text-xl font-bold leading-tight">어떤 내용이 궁금한가요?</h3>
                  <p className="mx-auto mt-2 max-w-sm text-center text-sm leading-6 text-[#625c57]">질문을 직접 적거나, 예시를 골라 시작해 보세요.</p>
                  <div className="mt-7 grid gap-2.5 sm:grid-cols-3">
                    {suggestions.map((item) => <button key={item} onClick={() => setQuestion(item)} className="min-h-12 rounded-md border border-[#e4e1dd] bg-white px-4 py-3 text-left text-sm leading-6 text-[#312d2a] transition-colors hover:bg-[#f5f4f2] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#227e9e]">{item}</button>)}
                  </div>
                </div>
                : messages.map((message, index) => <div key={`${index}-${message.role}`} className={message.role === "user" ? "ml-auto max-w-[88%] rounded-md border border-[#e4e1dd] bg-[#f5f4f2] px-4 py-3 text-sm leading-6 text-[#211e1c]" : "mr-auto max-w-[95%] text-sm leading-7 text-[#312d2a]"}>
                  {message.role === "assistant" && <p className="mb-1 text-xs font-bold text-[#312d2a]">수업 도우미</p>}
                  {message.content ? <p className="m-0 whitespace-pre-wrap">{message.content}</p> : busy && index === messages.length - 1 ? <p className="m-0 text-[#625c57]">자료를 살펴보고 있어요…</p> : null}
                  {message.sources?.length ? <div className="mt-3 flex flex-wrap gap-3 border-t border-[#e9e7e4] pt-2" aria-label="답변 근거">{message.sources.map(source => <span key={source} className="text-xs leading-5 text-[#625c57]">{source}</span>)}</div> : null}
                  {message.saved && <p className="mb-0 mt-2 text-xs leading-5 text-[#625c57]">질문과 답변을 저장했어요.</p>}
                </div>)}
                {busy && messages.length > 0 && messages[messages.length - 1]?.content ? <p className="mr-auto text-xs text-[#625c57]">답변 작성 중…</p> : null}
                {error && <p className="mr-auto border-l-2 border-[#d63b25] bg-[#fbf9f8] px-3 py-2 text-sm leading-6 text-[#9e2d1d]" role="alert">{error}</p>}
                <div ref={bottomRef} />
              </div>
              <div className="sr-only" role="status" aria-live="polite">{busy ? "강의 자료를 살펴보고 답변을 작성하고 있어요." : messages.at(-1)?.saved ? "질문과 답변을 저장했어요." : messages.length && !error ? "답변이 도착했어요." : ""}</div>
              <form onSubmit={ask} className="border-t border-[#e9e7e4] bg-white p-4 sm:px-6 sm:py-5">
                <label htmlFor="question" className="sr-only">질문 내용</label>
                <div className="flex items-end gap-3 rounded-md border border-[#d4cfca] bg-white p-2 pl-4 focus-within:border-[#227e9e] focus-within:ring-2 focus-within:ring-[#227e9e]/20">
                  <textarea id="question" name="question" autoComplete="off" rows={2} maxLength={1200} value={question} disabled={busy} onChange={(event) => setQuestion(event.target.value)} placeholder="예: 문제 정의문은 어떻게 쓰나요?…" className="max-h-32 min-h-12 flex-1 resize-y border-0 bg-transparent py-2 text-sm leading-6 text-[#161513] outline-none placeholder:text-[#716b66] focus:ring-0 disabled:opacity-60" />
                  <button type="submit" aria-label="질문 보내기" className="grid h-11 w-11 shrink-0 place-items-center rounded-[4px] bg-[#312d2a] text-white transition-colors hover:bg-[#47423e] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#227e9e] disabled:border disabled:border-[#e4e1dd] disabled:bg-[#fbf9f8] disabled:text-[#8b847e]" disabled={!question.trim() || busy}><svg viewBox="0 0 20 20" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="m3 10 14-7-4.5 14-2.7-5.8L3 10Z"/><path d="m9.8 11.2 3.5-3.5"/></svg></button>
                </div>
                <p className="mb-0 mt-2 px-1 text-xs leading-5 text-[#625c57]">질문과 답변은 수업 운영자가 확인할 수 있어요. 이름·연락처 등 개인정보는 적지 마세요. AI가 답하므로 중요한 내용은 강의자료와 확인해 주세요. AI 이용량이 발생할 수 있어요.</p>
              </form>
            </section>
          </div>
        </section>
      </main>
    </>
  );
}
