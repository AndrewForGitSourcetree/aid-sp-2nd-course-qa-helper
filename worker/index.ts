// /api 는 여기서, 나머지 화면은 정적 파일(ASSETS)이 처리한다.
import { Hono } from "hono";
import { findCoursePassages } from "./course-materials";
import { type Bindings, bad, clean, describeError, rateLimited } from "./lib";

const app = new Hono<{ Bindings: Bindings }>().basePath("/api");

app.use("*", async (c, next) => {
  await next();
  c.header("cache-control", "no-store");
  c.header("x-robots-tag", "noindex");
});

app.get("/health", c => c.json({ ok: true }));

app.post("/ai/ask", async c => {
  const body = await c.req.json().catch(() => ({})) as { question?: unknown; history?: unknown };
  const question = clean(body.question, 1200);
  if (!question) return bad(c, "궁금한 내용을 적어 주세요.");
  if (!c.env.BAZE_API_KEY || !c.env.BAZE_API_BASE) return bad(c, "AI 답변을 사용할 수 없어요. 관리자에게 알려 주세요.", 503);
  if (await rateLimited(c, "course-qa", 12, 60)) return bad(c, "질문이 잠시 몰리고 있어요. 1분 뒤 다시 시도해 주세요.", 429);

  const history = Array.isArray(body.history) ? body.history.slice(-6).flatMap(item => {
    if (!item || typeof item !== "object") return [];
    const entry = item as { role?: unknown; content?: unknown };
    if (entry.role !== "user" && entry.role !== "assistant") return [];
    const content = clean(entry.content, 1200);
    return content ? [{ role: entry.role, content }] : [];
  }) : [];
  const contextQuery = [...history.filter(item => item.role === "user").map(item => item.content), question].join(" ");
  const passages = findCoursePassages(contextQuery);
  const sources = [...new Set(passages.map(p => p.source))];
  const sourceText = passages.map(p => `[${p.source}] ${p.text}`).join("\n\n");
  const system = `당신은 '인공지능서비스기획' 수업의 AI 학습 도우미예요. 학생이 이해하기 쉽게 한국어 해요체로 답하세요. 제공된 자료만 사실 근거로 사용하고, 모르는 일정이나 규정은 추측하지 마세요. 관련 내용이 자료에 없으면 정확히 '현재 제공된 자료에서 근거를 찾지 못했어요. 담당 교수님께 확인해 주세요.'라고 안내하세요. 답변은 간결한 일반 문장으로 작성하고 마크다운 기호는 쓰지 마세요. 과제 답을 대신 완성하기보다 개념과 접근법을 설명하세요. 강의계획서의 과목·교수·학기·일정은 실습용 가상 자료라는 점을 필요할 때 밝혀 주세요.\n\n아래는 질문과 관련해 찾아낸 수업 자료예요. 이 자료의 내용을 벗어나 단정하지 마세요.\n${sourceText || "관련 자료를 찾지 못했어요."}`;
  const endpoint = `${c.env.BAZE_API_BASE.replace(/\/+$/, "")}/chat/completions`;
  let upstream: Response;
  try {
    upstream = await fetch(endpoint, {
      method: "POST",
      headers: { authorization: `Bearer ${c.env.BAZE_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({
        model: "gpt-6-luna",
        stream: true,
        max_tokens: 450,
        messages: [
          { role: "system", content: system },
          ...history,
          { role: "user", content: question },
        ],
      }),
    });
  } catch {
    return bad(c, "AI 요청을 완료하지 못했어요. 다시 시도해 주세요.", 503);
  }
  if (!upstream.ok || !upstream.body) {
    console.error(`[ai] gateway status=${upstream.status}`);
    return bad(c, "AI 요청을 완료하지 못했어요. 다시 시도해 주세요.", 503);
  }

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const reader = upstream.body!.getReader();
      let buffer = "";
      let answer = "";
      let finishReason: string | null = null;
      const forwardLine = (line: string) => {
        if (!line.startsWith("data: ")) return;
        const data = line.slice(6).trimEnd();
        if (data === "[DONE]") return;
        try {
          const payload = JSON.parse(data) as { choices?: Array<{ delta?: { content?: string }; finish_reason?: string | null }> };
          const choice = payload.choices?.[0];
          if (choice?.finish_reason) finishReason = choice.finish_reason;
          const delta = choice?.delta?.content;
          if (typeof delta === "string" && delta) {
            answer += delta;
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({ delta })}\n\n`));
          }
        } catch { /* gateway event metadata is not displayed */ }
      };
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const line of lines) forwardLine(line);
        }
        buffer += decoder.decode();
        if (buffer.trim()) forwardLine(buffer);
      } catch {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ error: "AI 요청을 완료하지 못했어요. 다시 시도해 주세요." })}\n\n`));
        controller.close();
        return;
      } finally {
        reader.releaseLock();
      }

      if (finishReason === "length") {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ error: "답변이 길어 끝까지 완성되지 않아 저장하지 않았어요. 질문을 조금 줄여 다시 시도해 주세요." })}\n\n`));
        controller.close();
        return;
      }
      if (!answer.trim()) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ error: "답변을 완성하지 못했어요. 다시 질문해 주세요." })}\n\n`));
        controller.close();
        return;
      }
      try {
        await c.env.DB.prepare("INSERT INTO qa_records (question, answer, sources, created_at) VALUES (?, ?, ?, ?)")
          .bind(question, answer.trim(), sources.join(", "), new Date().toISOString())
          .run();
      } catch {
        console.error("[qa] completed answer could not be saved");
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ error: "답변은 받았지만 기록을 저장하지 못했어요. 잠시 뒤 다시 시도해 주세요." })}\n\n`));
        controller.close();
        return;
      }
      controller.enqueue(encoder.encode(`data: ${JSON.stringify({ done: true, sources, saved: true })}\n\n`));
      controller.close();
    },
  });
  return new Response(stream, { headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform", connection: "keep-alive" } });
});

app.notFound(c => c.json({ error: "not found" }, 404));
app.onError((err, c) => {
  console.error(`[api] ${c.req.method} ${c.req.path} 500\n${describeError(err)}`);
  return c.json({ error: "잠시 뒤 다시 시도해 주세요" }, 500);
});

export default app;
