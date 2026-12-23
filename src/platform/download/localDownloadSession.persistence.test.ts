import { afterEach, describe, expect, it, vi } from "vitest";
import { LocalDownloadSession, validDownloadFilename } from "./localDownloadSession";
import {
  createLocalDownloadPersistence,
  LOCAL_DOWNLOAD_FORMATS,
  type LocalDownloadSnapshot,
} from "./localDownloadPersistence";

const snapshot = (
  id = "old",
  extra: Partial<LocalDownloadSnapshot> = {},
): LocalDownloadSnapshot => ({
  id,
  label: "Song",
  filename: "song.mp3",
  quality: "320",
  source: {
    id: "song",
    platform: "test",
    name: "Song",
    links: [{ name: "320", quality: 320, format: "mp3" }],
  },
  targetDirectory: "/Music",
  phase: "active",
  done: false,
  committed: false,
  received: 0,
  total: 0,
  ...extra,
});
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};
const sessions: LocalDownloadSession[] = [];
afterEach(() => {
  for (const session of sessions.splice(0)) session.dispose();
  vi.useRealTimers();
});
function setup(history: LocalDownloadSnapshot[] | Promise<LocalDownloadSnapshot[]> = [snapshot()]) {
  const persistence = {
    load: vi.fn(async () => history),
    save: vi.fn<(snapshots: readonly LocalDownloadSnapshot[]) => Promise<void>>(async () => {}),
  };
  const access = {
    current: vi.fn(() => true),
    start: vi.fn(async (request: { operationId: string }) => ({
      operationId: request.operationId,
    })),
    read: vi.fn(async (id: string) => ({
      operationId: id,
      code: "running",
      done: false,
      committed: false,
      received: 2 ** 40,
      total: 2 ** 41,
    })),
    cancel: vi.fn(async (id: string) => ({
      operationId: id,
      code: "cancelled",
      done: true,
      committed: false,
      received: 0,
      total: 0,
    })),
  };
  const resolveURL = vi.fn(async () => ({
    url: "https://example.test/NEW_SIGNED",
    format: "mp3",
  }));
  const deps = {
    persistence,
    access: vi.fn((token: string) => (token === "new-grant" ? access : undefined)),
    onCommitted: async () => {},
    directoryPath: () => "/Music",
    directoryToken: vi.fn((): string | undefined => "new-grant"),
    resolveURL,
  };
  const session = new LocalDownloadSession(deps);
  sessions.push(session);
  return { session, persistence, access, deps, resolveURL };
}
const input = {
  grantToken: "new-grant",
  filename: "new.mp3",
  label: "new",
  quality: "320",
  source: {
    id: "song",
    platform: "test",
    name: "song",
    links: [{ name: "320", quality: 320, format: "mp3", size: "0" }],
  },
  resolveURL: async () => ({
    url: "https://example.test/fresh",
    format: "mp3",
  }),
  url: "https://example.test/OLD_SIGNED",
};
it("retains more than 64 completed task records while releasing native operation slots", async () => {
  const f = setup([]);
  await f.session.restored;
  const live = new Map<string, string>();
  let filename = "";
  const access = {
    ...f.access,
    start: vi.fn(async (request: { operationId: string }) => {
      if (live.size) throw new Error("Native operation slot was not released");
      live.set(request.operationId, filename);
      return { operationId: request.operationId };
    }),
    read: vi.fn(async (id: string) => ({
      operationId: id,
      code: "ok",
      done: true,
      committed: true,
      received: 100,
      total: 100,
      ref: { grantToken: "new-grant", fileId: id, version: "v1", relativePath: live.get(id)! },
    })),
    forget: vi.fn(async (id: string) => live.delete(id)),
  };
  f.deps.access.mockReturnValue(access);
  for (let index = 0; index < 66; index++) {
    filename = `song-${index}.mp3`;
    const id = await f.session.start({ ...input, filename });
    expect(id).toBeTruthy();
    await f.session.refresh(id!);
  }
  expect(access.forget).toHaveBeenCalledTimes(65);
  expect(f.session.tasks.value).toHaveLength(66);
  const historical = f.session.tasks.value.find((task) => task.filename === "song-0.mp3");
  filename = "active.mp3";
  await f.session.start({ ...input, filename });
  expect(f.session.tasks.value.find((task) => task.id === historical?.id)).toBe(historical);
  await f.session.dispose();
  const stored = f.persistence.save.mock.lastCall?.[0];
  expect(stored).toHaveLength(67);
  expect(stored?.filter((task) => task.done && task.committed)).toHaveLength(66);
  expect(stored?.every((task) => typeof task.createdAt === "number")).toBe(true);
  const restarted = setup(stored ? [...stored] : []);
  await restarted.session.restored;
  expect(restarted.session.tasks.value.filter((task) => task.done && task.committed)).toHaveLength(
    66,
  );
  expect(
    restarted.session.tasks.value.find((task) => task.id === historical?.id)?.completedAt,
  ).toBe(historical?.completedAt);
});

describe("LocalDownloadSession candidate persistence seam", () => {
  it("restores success/failure and converts unfinished tasks without touching the backend", async () => {
    const { session, access } = setup([
      snapshot(),
      snapshot("success", { phase: "success", done: true, committed: true }),
      snapshot("failure", { phase: "failed", done: true }),
    ]);
    await session.restored;
    expect(session.tasks.value).toMatchObject([
      {
        id: "old",
        phase: "failed",
        done: true,
        interrupted: true,
        retryable: true,
      },
      { id: "success", phase: "success", retryable: false },
      { id: "failure", phase: "failed", retryable: true },
    ]);
    expect(access.read).not.toHaveBeenCalled();
    expect(access.start).not.toHaveBeenCalled();
    expect(await session.retire("success")).toBe(true);
    expect(session.tasks.value.map((task) => task.id)).toEqual(["old", "failure"]);
  });

  it("retries archived metadata using a new operation ID, current grant and newly resolved URL", async () => {
    const { session, access, resolveURL } = setup();
    await session.restored;
    const id = await session.retry("old");
    expect(id).toBeTruthy();
    expect(id).not.toBe("old");
    expect(resolveURL).toHaveBeenCalledOnce();
    expect(access.start).toHaveBeenCalledWith({
      operationId: id,
      grantToken: "new-grant",
      filename: "song.mp3",
      url: "https://example.test/NEW_SIGNED",
    });
  });

  it("restores only the replacement when shutdown interrupts an archived retry", async () => {
    let disk: unknown = null;
    const storage = {
      getItem: async () => structuredClone(disk),
      setItem: async (_key: string, value: unknown) => {
        disk = structuredClone(value);
      },
    };
    const persistence = createLocalDownloadPersistence(storage);
    await persistence.load();
    await persistence.save([snapshot()]);
    const { deps, access } = setup([]);
    const first = new LocalDownloadSession({
      ...deps,
      persistence: createLocalDownloadPersistence(storage),
    });
    sessions.push(first);
    await first.restored;
    const nativeStart = deferred<{ operationId: string }>();
    access.start.mockReturnValueOnce(nativeStart.promise);
    const retrying = first.retry("old");
    await vi.waitFor(() => expect(access.start).toHaveBeenCalledOnce());
    const id = access.start.mock.calls[0][0].operationId;
    expect(id).not.toBe("old");

    await first.dispose();
    nativeStart.resolve({ operationId: id });
    await retrying;
    const reopened = new LocalDownloadSession({
      ...deps,
      persistence: createLocalDownloadPersistence(storage),
    });
    sessions.push(reopened);
    await reopened.restored;

    expect(reopened.tasks.value.map((task) => task.id)).toEqual([id]);
    expect(reopened.tasks.value[0]).toMatchObject({ done: true, retryable: true });
    expect(access.start).toHaveBeenCalledOnce();
  });

  it("恢复 AAC 请求、M4A 容器的下载任务后仍可重试", async () => {
    const { session, access, resolveURL } = setup([
      snapshot("old", {
        filename: "song.m4a",
        source: {
          id: "song",
          name: "Song",
          platform: "kuwo",
          audioFormats: [{ format: "aac", output_format: "m4a" }],
          links: [{ name: "320", quality: 128, format: "aac" }],
        },
      }),
    ]);
    resolveURL.mockResolvedValue({ url: "https://example.test/fresh.m4a", format: "m4a" });
    await session.restored;
    const id = await session.retry("old");
    expect(id).toBeTruthy();
    expect(resolveURL).toHaveBeenCalledWith(
      "320",
      expect.objectContaining({
        platform: "kuwo",
        links: [expect.objectContaining({ format: "aac" })],
      }),
    );
    expect(access.start).toHaveBeenCalledWith(
      expect.objectContaining({ filename: "song.m4a", url: "https://example.test/fresh.m4a" }),
    );
  });

  it.each([
    ["mflac", "flac"],
    ["flac", "m4a"],
  ])("restores a %s request and keeps the resolved %s filename", async (requested, output) => {
    const source = {
      id: "song",
      platform: "catalog-provider",
      audioFormats: [{ format: requested, output_format: output }],
      name: "Song",
      links: [{ name: "encrypted", quality: 2000, format: requested }],
    };
    const { session, access, resolveURL } = setup([
      snapshot("encrypted", { source, quality: "encrypted", filename: `song.${output}` }),
    ]);
    resolveURL.mockResolvedValue({
      url: "http://127.0.0.1:49234/secret/__audio?audio_params=private",
      format: output,
    });
    await session.restored;
    const id = await session.retry("encrypted");
    expect(id).toBeTruthy();
    expect(resolveURL).toHaveBeenCalledWith("encrypted", {
      ...source,
      links: [{ ...source.links[0], size: "" }],
    });
    expect(access.start).toHaveBeenCalledWith(
      expect.objectContaining({ filename: `song.${output}` }),
    );
  });

  it("does not start when a current directory grant disappears during URL resolution", async () => {
    const { session, access, resolveURL, deps } = setup();
    await session.restored;
    const pending = deferred<{ url: string; format: string }>();
    resolveURL.mockReturnValue(pending.promise);
    const retry = session.retry("old");
    await Promise.resolve();
    deps.directoryToken.mockReturnValue(undefined);
    pending.resolve({ url: "https://example.test/fresh", format: "mp3" });
    expect(await retry).toBeUndefined();
    expect(access.start).not.toHaveBeenCalled();
  });

  it("merges late loaded history without overwriting an active task", async () => {
    const loaded = deferred<LocalDownloadSnapshot[]>();
    const { session, persistence } = setup(loaded.promise);
    const id = (await session.start(input))!;
    expect(persistence.save).not.toHaveBeenCalled();
    loaded.resolve([snapshot(), snapshot(id, { label: "stale" })]);
    await session.restored;
    expect(session.tasks.value.find((task) => task.id === id)).toMatchObject({
      label: "new",
      phase: "active",
      done: false,
    });
    expect(session.tasks.value).toHaveLength(2);
    await vi.waitFor(() => expect(persistence.save).toHaveBeenCalledOnce());
  });

  it("excludes tasks removed during restore without tracking IDs after restore", async () => {
    const loaded = deferred<LocalDownloadSnapshot[]>();
    const { session } = setup(loaded.promise);
    const removeTask = async () => {
      const id = (await session.start(input))!;
      session.invalidate(input.grantToken);
      expect(await session.retire(id)).toBe(true);
      return id;
    };

    const removed = await removeTask();
    loaded.resolve([snapshot(), snapshot(removed)]);
    await session.restored;
    expect(session.tasks.value.map(({ id }) => id)).toEqual([snapshot().id]);

    await removeTask();
    expect(session.tasks.value.map(({ id }) => id)).toEqual([snapshot().id]);
    expect(session["touched"]).toBeUndefined();
  });

  it("preserves the durable active snapshot on dispose and ignores late restore after dispose", async () => {
    const { session, persistence } = setup([]);
    await session.restored;
    await session.start(input);
    await vi.waitFor(() => expect(persistence.save).toHaveBeenCalledTimes(2));
    session.dispose();
    await Promise.resolve();
    expect(persistence.save).toHaveBeenCalledTimes(2);
    const delayed = deferred<LocalDownloadSnapshot[]>();
    const { session: late, persistence: lateStorage } = setup(delayed.promise);
    late.dispose();
    delayed.resolve([snapshot()]);
    await late.restored;
    expect(late.tasks.value).toEqual([]);
    expect(lateStorage.save).not.toHaveBeenCalled();
  });

  it("reports load failure and never overwrites corrupt history", async () => {
    const loaded = deferred<LocalDownloadSnapshot[]>();
    const { session, persistence } = setup(loaded.promise);
    loaded.reject(new Error("corrupt"));
    await session.restored;
    await session.start(input);
    await Promise.resolve();
    expect(session.persistenceError.value).toBe("mygo.downloads.loadFailed");
    expect(persistence.save).not.toHaveBeenCalled();
    expect(session["touched"]).toBeUndefined();
  });

  it("serializes session saves and exposes storage failure", async () => {
    const { session, persistence } = setup([]);
    await session.restored;
    await vi.waitFor(() => expect(persistence.save).toHaveBeenCalledOnce());
    const write = deferred<void>();
    persistence.save.mockReturnValueOnce(write.promise);
    const id = (await session.start(input))!;
    await session.refresh(id);
    expect(persistence.save).toHaveBeenCalledTimes(2);
    write.reject(new Error("quota"));
    persistence.save.mockRejectedValue(new Error("quota"));
    await vi.waitFor(() =>
      expect(session.persistenceError.value).toBe("mygo.downloads.saveFailed"),
    );
  });

  it("accepts >32MiB progress, keeps polling beyond two minutes, and permits all supported extensions", async () => {
    vi.useFakeTimers();
    const { session, access } = setup([]);
    await session.restored;
    const id = (await session.start(input))!;
    await session.refresh(id);
    expect(session.tasks.value[0]).toMatchObject({
      phase: "active",
      received: 2 ** 40,
    });
    await vi.advanceTimersByTimeAsync(121000);
    const reads = access.read.mock.calls.length;
    await vi.advanceTimersByTimeAsync(1000);
    expect(access.read.mock.calls.length).toBeGreaterThan(reads);
    for (const format of LOCAL_DOWNLOAD_FORMATS)
      expect(validDownloadFilename(`song.${format}`)).toBe(true);
  });

  it("does not let more than 64 history rows consume live download capacity", async () => {
    const { session, access } = setup(
      Array.from({ length: 70 }, (_, i) => snapshot(String(i), { done: true, phase: "failed" })),
    );
    await session.restored;
    expect(await session.start(input)).toBeTruthy();
    expect(access.start).toHaveBeenCalledOnce();
  });
  it("waits for old writes before a replacement session loads history", async () => {
    let disk: LocalDownloadSnapshot[] = [snapshot("A")];
    const gate = deferred<void>();
    let writes = 0;
    const storage = {
      load: vi.fn(async () => structuredClone(disk)),
      save: vi.fn(async (rows: readonly LocalDownloadSnapshot[]) => {
        if (++writes === 2) await gate.promise;
        disk = structuredClone([...rows]);
      }),
    };
    const first = setup([]);
    first.session.dispose();
    const old = new LocalDownloadSession({ ...first.deps, persistence: storage });
    sessions.push(old);
    await old.restored;
    await vi.waitFor(() => expect(storage.save).toHaveBeenCalledOnce());
    const id = await old.start(input);
    await vi.waitFor(() => expect(storage.save).toHaveBeenCalledTimes(2));
    const closing = old.dispose();
    const next = new LocalDownloadSession({
      ...first.deps,
      persistence: storage,
      deferRestore: true,
    });
    sessions.push(next);
    expect(storage.load).toHaveBeenCalledTimes(1);
    gate.resolve();
    await closing;
    await next.restoreHistory();
    expect(next.tasks.value.map((task) => task.id)).toContain(id);
    expect(next.tasks.value.map((task) => task.id)).toContain("A");
  });
  it("persists a supported download when its song also offers unsupported alternatives", async () => {
    const { session, persistence } = setup([]);
    await session.restored;
    const id = await session.start({
      ...input,
      source: {
        ...input.source,
        links: [
          ...input.source.links,
          { name: "unsupported", quality: 1, format: "xyz", size: "1" },
        ],
      },
    });
    await vi.waitFor(() =>
      expect(persistence.save.mock.calls.at(-1)?.[0].some((row) => row.id === id)).toBe(true),
    );
    expect(() => session.invalidate("new-grant")).not.toThrow();
    await session.dispose();
    const saved = persistence.save.mock.calls.at(-1)?.[0];
    expect(saved?.find((row) => row.id === id)?.source?.links.map((link) => link.format)).toEqual([
      "mp3",
    ]);
    expect(session.persistenceError.value).toBeUndefined();
  });
  it("still cancels and removes a live task if its archive projection fails", async () => {
    const { session, access } = setup([]);
    await session.restored;
    await session.start({
      ...input,
      source: { ...input.source, links: [{ ...input.source.links[0], quality: Infinity }] },
    });
    expect(() => session.invalidate("new-grant")).not.toThrow();
    await vi.waitFor(() => expect(access.cancel).toHaveBeenCalledOnce());
    expect(session.tasks.value).toEqual([]);
    expect(session.persistenceError.value).toBe("mygo.downloads.saveFailed");
    await session.dispose();
  });
});
