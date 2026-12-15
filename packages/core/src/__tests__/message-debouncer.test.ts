import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_DEBOUNCE_WINDOW_MS,
  DebouncedMessageBatch,
  MessageDebouncer,
} from "../message-debouncer.js";
import { NormalizedMessage } from "../models.js";

function makeMessage(
  overrides: Partial<NormalizedMessage> = {},
): NormalizedMessage {
  return {
    id: overrides.id ?? "msg-1",
    platform: overrides.platform ?? "messenger-web",
    threadId: overrides.threadId ?? "thread-1",
    direction: overrides.direction ?? "incoming",
    senderName: overrides.senderName ?? "Linh",
    text: overrides.text ?? "Alo tối nay rảnh không?",
    timestamp: overrides.timestamp ?? 1_760_000_000_000,
  };
}

describe("MessageDebouncer", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("coalesces consecutive incoming messages within default 5000ms window and resets timer on new messages", async () => {
    const flushed: DebouncedMessageBatch[] = [];
    const debouncer = new MessageDebouncer({
      onFlush: (batch) => {
        flushed.push(batch);
      },
    });

    expect(DEFAULT_DEBOUNCE_WINDOW_MS).toBe(5000);

    debouncer.enqueue(makeMessage({ id: "m1", text: "Ê" }));
    await vi.advanceTimersByTimeAsync(3000);
    expect(flushed).toHaveLength(0);

    // Second message arrives at 3000ms -> resets 5000ms timer to 8000ms
    debouncer.enqueue(makeMessage({ id: "m2", text: "Tối nay rảnh không" }));
    await vi.advanceTimersByTimeAsync(3000);
    expect(flushed).toHaveLength(0);

    // Third message arrives at 6000ms -> resets 5000ms timer to 11000ms
    debouncer.enqueue(makeMessage({ id: "m3", text: "Đi ăn bún đậu nhé" }));
    await vi.advanceTimersByTimeAsync(4999);
    expect(flushed).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(1);
    expect(flushed).toHaveLength(1);
    expect(flushed[0]?.messages.map((m) => m.id)).toEqual(["m1", "m2", "m3"]);
    expect(flushed[0]?.latestMessage.text).toBe("Đi ăn bún đậu nhé");
    expect(debouncer.getPendingCount("messenger-web", "thread-1")).toBe(0);

    debouncer.dispose();
  });

  it("deduplicates repeated message IDs in the same pending batch", async () => {
    const flushed: DebouncedMessageBatch[] = [];
    const debouncer = new MessageDebouncer({
      windowMs: 2000,
      onFlush: (batch) => {
        flushed.push(batch);
      },
    });

    const first = debouncer.enqueue(makeMessage({ id: "dup-1", text: "Hello" }));
    const dup = debouncer.enqueue(makeMessage({ id: "dup-1", text: "Hello" }));

    expect(first.accepted).toBe(true);
    expect(dup.accepted).toBe(false);
    expect(dup.reason).toBe("duplicate_ignored");
    expect(dup.pendingCount).toBe(1);

    await vi.advanceTimersByTimeAsync(2000);
    expect(flushed).toHaveLength(1);
    expect(flushed[0]?.messages).toHaveLength(1);
    debouncer.dispose();
  });

  it("isolates timers and buffers across separate threads and platforms", async () => {
    const flushed: DebouncedMessageBatch[] = [];
    const debouncer = new MessageDebouncer({
      windowMs: 5000,
      onFlush: (batch) => {
        flushed.push(batch);
      },
    });

    debouncer.enqueue(
      makeMessage({ id: "a1", platform: "messenger-web", threadId: "t-a", text: "Tin A" }),
    );
    await vi.advanceTimersByTimeAsync(2000);
    debouncer.enqueue(
      makeMessage({ id: "b1", platform: "zalo-web", threadId: "t-b", text: "Tin B" }),
    );

    await vi.advanceTimersByTimeAsync(3000);
    expect(flushed).toHaveLength(1);
    expect(flushed[0]?.threadId).toBe("t-a");

    await vi.advanceTimersByTimeAsync(2000);
    expect(flushed).toHaveLength(2);
    expect(flushed[1]?.platform).toBe("zalo-web");
    expect(flushed[1]?.threadId).toBe("t-b");
    debouncer.dispose();
  });

  it("ignores outgoing messages and cancels pending incoming batch when user replies manually", async () => {
    const flushed: DebouncedMessageBatch[] = [];
    const debouncer = new MessageDebouncer({
      windowMs: 5000,
      onFlush: (batch) => {
        flushed.push(batch);
      },
    });

    debouncer.enqueue(makeMessage({ id: "in-1", direction: "incoming", text: "Alo" }));
    expect(debouncer.getPendingCount("messenger-web", "thread-1")).toBe(1);

    const outResult = debouncer.enqueue(
      makeMessage({
        id: "out-1",
        direction: "outgoing",
        senderName: "Mình",
        text: "Đây mình nghe đây",
      }),
    );

    expect(outResult.accepted).toBe(false);
    expect(outResult.reason).toBe("outgoing_cancelled_pending");
    expect(debouncer.getPendingCount("messenger-web", "thread-1")).toBe(0);

    await vi.advanceTimersByTimeAsync(10_000);
    expect(flushed).toHaveLength(0);
    debouncer.dispose();
  });

  it("forces flush at maxWaitMs during prolonged continuous message bursts", async () => {
    const flushed: DebouncedMessageBatch[] = [];
    const debouncer = new MessageDebouncer({
      windowMs: 5000,
      maxWaitMs: 9000,
      onFlush: (batch) => {
        flushed.push(batch);
      },
    });

    debouncer.enqueue(makeMessage({ id: "m1", text: "1" }));
    await vi.advanceTimersByTimeAsync(4000);
    debouncer.enqueue(makeMessage({ id: "m2", text: "2" }));
    await vi.advanceTimersByTimeAsync(4000);
    debouncer.enqueue(makeMessage({ id: "m3", text: "3" }));

    // 8000ms elapsed; maxWaitMs=9000ms triggers at +1000ms even though debounce wanted +5000ms
    await vi.advanceTimersByTimeAsync(1000);
    expect(flushed).toHaveLength(1);
    expect(flushed[0]?.messages.map((m) => m.id)).toEqual(["m1", "m2", "m3"]);
    debouncer.dispose();
  });

  it("supports flushNow and cancel explicitly", async () => {
    const flushed: DebouncedMessageBatch[] = [];
    const debouncer = new MessageDebouncer({
      windowMs: 5000,
      onFlush: (batch) => {
        flushed.push(batch);
      },
    });

    debouncer.enqueue(makeMessage({ id: "m1", threadId: "t1" }));
    debouncer.enqueue(makeMessage({ id: "m2", threadId: "t2" }));

    expect(debouncer.cancel("messenger-web", "t1")).toBe(true);
    expect(await debouncer.flushNow("messenger-web", "t2")).toBe(true);

    expect(flushed).toHaveLength(1);
    expect(flushed[0]?.threadId).toBe("t2");
    debouncer.dispose();
  });
});
