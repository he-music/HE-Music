import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as Vue from "vue";
import { compileScript, parse } from "vue/compiler-sfc";
import ts from "typescript";
import { LocalMetadataSession } from "@/platform/metadata/localMetadataSession";
import {
  LocalMetadataMatch,
  type MetadataMatchAPI,
  type MetadataMatchResourceLoader,
} from "@/platform/metadata/localMetadataMatch";
import { createMetadataMatchAPI } from "@/platform/metadata/localMetadataMatchAPI";
import { createMetadataMatchResourceLoader } from "@/platform/metadata/localMetadataMatchResources";
import { FeatureSupportFlag } from "@/api/platform";
import type { MetadataResult, ScanEntry } from "@/platform/mygo.bindings";

const matchRequests = vi.hoisted(() => vi.fn());
vi.mock("@/core/http/request", () => ({
  default: vi.fn(() => {
    throw new Error("Legacy API must not be used");
  }),
  API_URL: "",
  requestHemusic: matchRequests,
}));
vi.mock("@/utils/env", () => ({ isElectron: false }));

type ElementNode = {
  tag: string;
  text: string;
  props: Record<string, unknown>;
  children: ElementNode[];
  parent: ElementNode | null;
  addEventListener(): void;
  removeEventListener(): void;
  getRootNode(): object;
  tagName: string;
  value?: string;
};
const node = (tag: string, text = ""): ElementNode => ({
  tag,
  tagName: tag.toUpperCase(),
  text,
  props: {},
  children: [],
  parent: null,
  addEventListener() {},
  removeEventListener() {},
  getRootNode: () => ({ activeElement: null }),
});
const flush = async () => {
  for (let index = 0; index < 8; index++) await Promise.resolve();
  await Vue.nextTick();
};
const cleanups: Array<() => void> = [];

afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const entry: ScanEntry = {
  ref: { grantToken: "grant", relativePath: "song.mp3", fileId: "file", version: "one" },
  relativePath: "song.mp3",
  filename: "song.mp3",
  size: 1,
  metadata: {
    Container: "MP3",
    Title: "old",
    Artists: ["artist"],
    Album: "album",
    AlbumArtists: [],
    Comment: "",
    Lyrics: "",
    Pictures: [],
    PicturesLoaded: true,
    DurationSeconds: 1,
    BitrateKbps: 1,
    SampleRateHz: 1,
    Channels: 2,
    BitsPerSample: 0,
    Codec: "MP3",
  },
};
const readResult = {
  code: "ok",
  committed: true,
  ref: entry.ref,
  sha256: "sha",
  info: entry.metadata,
};

function mount(
  session: object,
  api?: MetadataMatchAPI & { loadResources: MetadataMatchResourceLoader },
) {
  vi.stubGlobal("Document", class {});
  vi.stubGlobal("ShadowRoot", class {});
  const source = readFileSync(resolve(__dirname, "MygoSongInfoEditor.vue"), "utf8");
  const { descriptor } = parse(source, { filename: "MygoSongInfoEditor.vue" });
  const script = compileScript(descriptor, { id: "MygoSongInfoEditor.vue", inlineTemplate: true });
  const compiled = ts.transpileModule(script.content, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const platforms = Vue.reactive({
    options: [
      { id: "a", shortname: "A", status: 1 },
      { id: "b", shortname: "B", status: 1 },
    ],
    loaded: true,
    loading: false,
    loginRequired: false,
    featureSupportList: () => platforms.options,
    loadPlatforms: vi.fn(async () => {}),
  });
  const copyData = vi.fn();
  const modules: Record<string, unknown> = {
    vue: Vue,
    "@/utils/helper": { copyData },
    "@/utils/rules": {
      useFormRule: () => ({ textRule: { required: true, message: "rule.required" } }),
    },
    "vue-i18n": { useI18n: () => ({ t: (key: string) => key }) },
    "@/platform/metadata/localMetadataSession": {},
    "@/stores": { useSettingStore: () => ({}), useDataStore: () => ({ token: "" }) },
    "@/stores/platform": { usePlatformStore: () => platforms },
    "@/api/platform": { FeatureSupportFlag },
    "@/platform/metadata/localMetadataMatch": { LocalMetadataMatch },
    "@/platform/metadata/localMetadataMatchAPI": { createMetadataMatchAPI: () => api },
    "@/platform/metadata/localMetadataMatchResources": {
      createMetadataMatchResourceLoader: () => api?.loadResources,
    },
    "@/platform/mygo.bindings": {},
  };
  const exports: { default?: Vue.Component } = {};
  new Function("require", "exports", compiled)((name: string) => modules[name], exports);
  const renderer = Vue.createRenderer<ElementNode, ElementNode>({
    createElement: (tag) => node(tag),
    createText: (text) => node("text", text),
    createComment: (text) => node("comment", text),
    insert(child, parent, anchor) {
      const old = child.parent?.children.indexOf(child) ?? -1;
      if (old >= 0) child.parent?.children.splice(old, 1);
      const index = anchor ? parent.children.indexOf(anchor) : -1;
      parent.children.splice(index < 0 ? parent.children.length : index, 0, child);
      child.parent = parent;
    },
    remove(child) {
      const index = child.parent?.children.indexOf(child) ?? -1;
      if (index >= 0) child.parent?.children.splice(index, 1);
      child.parent = null;
    },
    setText(target, text) {
      target.text = text;
    },
    setElementText(target, text) {
      target.text = text;
      target.children = [];
    },
    patchProp(target, key, _old, value) {
      target.props[key] = value;
      if (key === "value") target.value = value;
    },
    parentNode: (target) => target.parent,
    nextSibling: (target) =>
      target.parent?.children[target.parent.children.indexOf(target) + 1] ?? null,
  });
  const root = node("root");
  if (!exports.default) throw new Error("Missing compiled production component");
  const component = exports.default;
  const onClose = vi.fn();
  const validate = vi.fn(async () => {});
  const currentEntry = Vue.shallowRef(entry);
  const currentSession = Vue.shallowRef(session);
  const app = renderer.createApp(
    Vue.defineComponent({
      setup: () => () =>
        Vue.h(component, { entry: currentEntry.value, session: currentSession.value, onClose }),
    }),
  );
  const passthrough = Vue.defineComponent({
    inheritAttrs: false,
    setup(_props, { attrs, slots }) {
      return () => Vue.h("div", attrs, slots.default?.());
    },
  });
  const input = (tags = false) =>
    Vue.defineComponent({
      inheritAttrs: false,
      setup(_props, { attrs }) {
        return () =>
          Vue.h(attrs.type === "textarea" ? "textarea" : "input", {
            ...attrs,
            value: Array.isArray(attrs.value) ? attrs.value.join(", ") : attrs.value,
            "onUpdate:modelValue":
              typeof attrs["onUpdate:value"] === "function"
                ? (value: string) => {
                    const update = attrs["onUpdate:value"];
                    if (typeof update === "function")
                      update(
                        tags
                          ? value
                              .split(",")
                              .map((v) => v.trim())
                              .filter(Boolean)
                          : value,
                      );
                  }
                : undefined,
          });
      },
    });
  for (const name of [
    "NAlert",
    "NTabs",
    "NTabPane",
    "NFlex",
    "NText",
    "NSelect",
    "NList",
    "NListItem",
    "NScrollbar",
    "NInputGroup",
    "NFormItem",
    "NFormItemGi",
    "NGrid",
    "SvgIcon",
  ])
    app.component(name, passthrough);
  app.component(
    "NForm",
    Vue.defineComponent({
      inheritAttrs: false,
      setup(_props, { attrs, slots, expose }) {
        expose({ validate });
        return () => Vue.h("div", attrs, slots.default?.());
      },
    }),
  );
  app.component("NInput", input());
  app.component("NInputNumber", input());
  app.component("NDynamicTags", input(true));
  app.component(
    "NButton",
    Vue.defineComponent({
      inheritAttrs: false,
      setup(_props, { attrs, slots }) {
        return () =>
          Vue.h("button", { ...attrs, type: attrs["attr-type"] ?? "button" }, slots.default?.());
      },
    }),
  );
  app.mount(root);
  const all = (target = root): ElementNode[] => [
    target,
    ...target.children.flatMap((child) => all(child)),
  ];
  const text = (target: ElementNode): string => target.text + target.children.map(text).join("");
  let closed = false;
  const close = () => {
    if (!closed) {
      closed = true;
      app.unmount();
    }
  };
  cleanups.push(close);
  return {
    platforms,
    onClose,
    validate,
    copyData,
    root,
    all,
    text,
    close,
    setSession: (value: object) => {
      currentSession.value = value;
    },
    setEntry: (value: ScanEntry) => {
      currentEntry.value = value;
    },
  };
}

describe("MygoSongInfoEditor renderer", () => {
  it("展示并复制歌曲的 SHA-256 基线", async () => {
    const sha256 = "ab".repeat(32);
    const ui = mount({ ...matchSession(), read: async () => ({ ...readResult, sha256 }) });
    await flush();

    const field = ui.all().find((node) => node.props.label === "SHA-256");
    if (!field) throw new Error("未找到 SHA-256 字段");
    expect(ui.all(field).find((node) => node.tag === "input")?.value).toBe(sha256);
    const copy = ui.all(field).find((node) => node.tag === "button")?.props.onClick;
    if (typeof copy !== "function") throw new Error("未找到复制 SHA-256 按钮");
    copy();
    expect(ui.copyData).toHaveBeenCalledWith(sha256);
  });

  it("keeps reconcile available after read failure and routes it through the session operation", async () => {
    const reconcile = vi.fn(async () => ({
      code: "pending",
      committed: false,
      refresh: "not_required" as const,
    }));
    const session = Vue.reactive({
      operation: {
        operationId: "a".repeat(64),
        ref: entry.ref,
        completion: new Promise<never>(() => {}),
      },
      read: vi.fn(async () => {
        throw new Error("read");
      }),
      save: vi.fn(),
      reconcile,
    });
    const ui = mount(session);
    await flush();
    expect(ui.text(ui.root)).toContain("local_metadata.read_failed");
    const button = ui
      .all()
      .find((item) => item.props.onClick && ui.text(item) === "local_metadata.reconcile");
    expect(button).toBeDefined();
    await (button?.props.onClick as () => Promise<void>)();
    expect(reconcile).toHaveBeenCalledWith("a".repeat(64));
  });

  it("uses an immutable confirmed patch and ignores an older FileReader callback", async () => {
    const saveGate = new Promise<never>(() => undefined);
    const save = vi.fn(() => saveGate);
    const session = Vue.reactive({
      operation: undefined,
      read: vi.fn(async () => readResult),
      save,
      reconcile: vi.fn(),
    });
    vi.stubGlobal("window", { confirm: vi.fn(() => true) });
    class Reader {
      static readers: Reader[] = [];
      result: string | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor() {
        Reader.readers.push(this);
      }
      readAsDataURL() {}
    }
    vi.stubGlobal("FileReader", Reader);
    const ui = mount(session);
    await flush();
    const inputs = ui.all().filter((item) => item.tag === "input");
    const title = inputs.find((item) => typeof item.props["onUpdate:modelValue"] === "function");
    (title?.props["onUpdate:modelValue"] as (value: string) => void)("edited");
    const form = ui.all().find((item) => item.tag === "form");
    void (form?.props.onSubmit as (event: { preventDefault(): void }) => Promise<void>)({
      preventDefault() {},
    });
    await Promise.resolve();
    expect(save).toHaveBeenCalledWith(
      entry.ref,
      "sha",
      expect.objectContaining({ Title: "edited" }),
    );
    const file = inputs.find((item) => item.props.type === "file");
    const change = file?.props.onChange as (event: {
      target: { files: File[]; value: string };
    }) => void;
    change({ target: { files: [{ type: "image/png", size: 1 } as File], value: "a" } });
    change({ target: { files: [{ type: "image/png", size: 1 } as File], value: "b" } });
    Reader.readers[1].result = "data:image/png;base64,B";
    Reader.readers[1].onload?.();
    Reader.readers[0].result = "data:image/png;base64,A";
    Reader.readers[0].onload?.();
    await flush();
    expect(ui.all().find((item) => item.tag === "img")?.props.src).toBe("data:image/png;base64,B");
  });
});

function submit(ui: ReturnType<typeof mount>): Promise<void> {
  const handler = ui.all().find((item) => item.tag === "form")?.props.onSubmit;
  if (typeof handler !== "function") throw new Error("missing submit");
  return handler({ preventDefault() {} });
}
function edit(ui: ReturnType<typeof mount>, value: string): void {
  const handler = ui
    .all()
    .find((item) => item.tag === "input" && typeof item.props["onUpdate:modelValue"] === "function")
    ?.props["onUpdate:modelValue"];
  if (typeof handler !== "function") throw new Error("missing title model");
  handler(value);
}
function select(ui: ReturnType<typeof mount>, mime: string, size: number): void {
  const handler = ui.all().find((item) => item.props.type === "file")?.props.onChange;
  if (typeof handler !== "function") throw new Error("missing cover change");
  handler({ target: { files: [{ type: mime, size }], value: "fixture" } });
}

it("validates the form, saves on the explicit button without native confirm, and closes after success", async () => {
  const save = vi.fn(async () => ({
    committed: true,
    code: "ok",
    ref: entry.ref,
    refresh: "complete",
  }));
  const ui = mount({ read: vi.fn(async () => readResult), save });
  await flush();
  const confirm = vi.fn(() => false);
  vi.stubGlobal("window", { confirm });
  edit(ui, "first");
  await submit(ui);
  expect(ui.validate).toHaveBeenCalledOnce();
  expect(confirm).not.toHaveBeenCalled();
  expect(save).toHaveBeenCalledWith(
    entry.ref,
    "sha",
    expect.objectContaining({ Title: "first", AlbumArtists: null, Pictures: null }),
  );
  expect(ui.onClose).toHaveBeenCalledOnce();
});

it("discards a captured patch if the form changes during asynchronous validation", async () => {
  const save = vi.fn();
  const ui = mount({ read: vi.fn(async () => readResult), save });
  await flush();
  let complete!: () => void;
  ui.validate.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        complete = resolve;
      }),
  );
  edit(ui, "first");
  const pending = submit(ui);
  edit(ui, "second");
  complete();
  await pending;
  expect(save).not.toHaveBeenCalled();
  await submit(ui);
  expect(save).toHaveBeenCalledWith(entry.ref, "sha", expect.objectContaining({ Title: "second" }));
});

it("ignores a read from a previous entry and a read after unmount", async () => {
  let finish!: (value: typeof readResult) => void;
  const late = new Promise<typeof readResult>((resolve) => (finish = resolve));
  const read = vi
    .fn()
    .mockReturnValueOnce(late)
    .mockResolvedValue({ ...readResult, info: { ...entry.metadata, Title: "new-view" } });
  const ui = mount({ read });
  await flush();
  ui.setEntry({ ...entry, ref: { ...entry.ref, fileId: "other" } });
  await flush();
  finish(readResult);
  await flush();
  expect(titleValue(ui)).toBe("new-view");
  ui.close();
  await flush();
});

it("rejects SVG, unknown MIME and over-limit covers and protects clear/unmount against late readers", async () => {
  class Reader {
    static readers: Reader[] = [];
    result: string | null = null;
    onload?: () => void;
    onerror?: () => void;
    constructor() {
      Reader.readers.push(this);
    }
    readAsDataURL() {}
  }
  vi.stubGlobal("FileReader", Reader);
  const ui = mount({ read: vi.fn(async () => readResult) });
  await flush();
  for (const [mime, size] of [
    ["image/svg+xml", 10],
    ["", 10],
    ["image/png", 4 * 1024 * 1024 + 1],
  ] as const)
    select(ui, mime, size);
  expect(Reader.readers).toHaveLength(0);
  select(ui, "image/png", 4 * 1024 * 1024);
  expect(Reader.readers).toHaveLength(1);
  const clear = ui.all().find((item) => ui.text(item) === "local_metadata.clear_cover")
    ?.props.onClick;
  if (typeof clear !== "function") throw new Error("missing clear");
  clear();
  Reader.readers[0].result = "data:image/png;base64,A";
  Reader.readers[0].onload?.();
  await flush();
  expect(ui.all().find((item) => item.tag === "img")?.props.src).toBe("/images/song.jpg?asset");
  select(ui, "image/png", 1);
  ui.close();
  Reader.readers[1].result = "data:image/png;base64,B";
  Reader.readers[1].onload?.();
  await flush();
  expect(ui.root.children).toHaveLength(0);
});

it("keeps the close action independent from saving and never calls cancel", async () => {
  let complete!: (value: { code: string; committed: boolean; refresh: string }) => void;
  const save = vi.fn(() => new Promise((resolve) => (complete = resolve)));
  const cancel = vi.fn();
  const ui = mount({ read: vi.fn(async () => readResult), save, cancel });
  vi.stubGlobal("window", { confirm: () => true });
  await flush();
  const pending = submit(ui);
  await flush();
  ui.close();
  expect(save).toHaveBeenCalledOnce();
  expect(cancel).not.toHaveBeenCalled();
  complete({ code: "ok", committed: true, refresh: "complete" });
  await pending;
});

it("shows partial refresh failure and blocks reuse of the committed baseline", async () => {
  const save = vi.fn(async () => ({
    committed: true,
    code: "ok",
    ref: entry.ref,
    refresh: "failed",
  }));
  const ui = mount({ read: vi.fn(async () => readResult), save });
  vi.stubGlobal("window", { confirm: () => true });
  await flush();
  await submit(ui);
  await flush();
  expect(ui.text(ui.root)).toContain("local_metadata.saved_refresh_failed");
  expect(ui.text(ui.root)).not.toMatch(/local_metadata\.saved(?!_)/);
  await submit(ui);
  expect(save).toHaveBeenCalledOnce();
});

it("renders saved only after the real session refresh finishes", async () => {
  let refreshDone!: () => void;
  const refresh = new Promise<void>((resolve) => (refreshDone = resolve));
  const release = vi.fn();
  const session = new LocalMetadataSession({
    access: () => ({
      current: () => true,
      read: async () => readResult,
      save: async () => ({
        code: "ok",
        committed: true,
        ref: { ...entry.ref, fileId: "a".repeat(64), version: "b".repeat(64) },
      }),
      cancel: async () => ({ code: "ok", committed: false }),
    }),
    blockAudio: () => release,
    refreshLibrary: () => refresh,
  });
  const ui = mount(session);
  vi.stubGlobal("window", { confirm: () => true });
  await flush();
  const saving = submit(ui);
  await flush();
  expect(ui.text(ui.root)).not.toMatch(/local_metadata\.saved(?!_)/);
  expect(release).not.toHaveBeenCalled();
  refreshDone();
  await saving;
  await flush();
  expect(ui.onClose).toHaveBeenCalledOnce();
  expect(release).toHaveBeenCalledOnce();
});

it("renders committed errors without ref as changed originals requiring manual recovery", async () => {
  const save = vi.fn(async () => ({
    committed: true,
    code: "durability_uncertain",
    refresh: "complete",
    recoveryName: "album/backup.mp3",
    residualNames: ["album/work.mp3"],
  }));
  const ui = mount({ read: async () => readResult, save });
  vi.stubGlobal("window", { confirm: () => true });
  await flush();
  await submit(ui);
  await flush();
  expect(ui.text(ui.root)).toContain("local_metadata.committed_needs_review");
  expect(ui.text(ui.root)).toContain("album/backup.mp3");
  expect(ui.text(ui.root)).toContain("album/work.mp3");
  await submit(ui);
  expect(save).toHaveBeenCalledOnce();
});

it("submits explicit empty values for cleared tags and covers while preserving untouched fields", async () => {
  const save = vi.fn(async () => ({ code: "conflict", committed: false, refresh: "not_required" }));
  const ui = mount({ read: async () => readResult, save });
  vi.stubGlobal("window", { confirm: () => true });
  await flush();
  const artists = ui.all().filter((item) => item.tag === "input")[2]?.props["onUpdate:modelValue"];
  if (typeof artists !== "function") throw new Error("missing artists");
  artists("");
  const clear = ui.all().find((item) => ui.text(item) === "local_metadata.clear_cover")
    ?.props.onClick;
  if (typeof clear !== "function") throw new Error("missing clear");
  clear();
  await submit(ui);
  expect(save).toHaveBeenCalledWith(entry.ref, "sha", {
    Title: null,
    Artists: [],
    Album: null,
    AlbumArtists: null,
    Comment: null,
    Lyrics: null,
    Pictures: [],
  });
});

it.each([false, true])(
  "does not reconcile another target or clear B baseline when B read fails: %s",
  async (readFails) => {
    const reconcile = vi.fn(async () => ({
      code: "ok",
      committed: true,
      refresh: "complete",
      ref: entry.ref,
    }));
    const save = vi.fn(async () => ({
      code: "conflict",
      committed: false,
      refresh: "not_required",
    }));
    const read = vi.fn().mockResolvedValueOnce(readResult);
    if (readFails) read.mockRejectedValue(new Error("B read"));
    else read.mockResolvedValue({ ...readResult, info: { ...entry.metadata, Title: "B title" } });
    const ui = mount({
      operation: {
        operationId: "a".repeat(64),
        ref: entry.ref,
        completion: new Promise<never>(() => {}),
      },
      read,
      save,
      reconcile,
    });
    await flush();
    const b = {
      ...entry,
      relativePath: "other.mp3",
      ref: { ...entry.ref, relativePath: "other.mp3", fileId: "B" },
    };
    ui.setEntry(b);
    await flush();
    const button = ui.all().find((item) => ui.text(item) === "local_metadata.reconcile");
    expect(button?.props.disabled).toBe(true);
    const handler = button?.props.onClick;
    if (typeof handler !== "function") throw new Error("missing reconcile");
    await handler();
    await flush();
    expect(reconcile).not.toHaveBeenCalled();
    expect(ui.text(ui.root)).not.toMatch(/local_metadata\.saved(?!_)/);
    expect(ui.text(ui.root)).toContain("local_metadata.other_pending");
    expect(ui.text(ui.root)).toContain("song.mp3");
    if (!readFails) {
      vi.stubGlobal("window", { confirm: () => true });
      await submit(ui);
      expect(save).toHaveBeenCalledWith(b.ref, "sha", expect.objectContaining({ Title: null }));
    }
  },
);

it("reconciles the same grant and path after a read conflict with a different identity", async () => {
  const reconcile = vi.fn(async () => ({
    code: "ok",
    committed: true,
    refresh: "complete",
    ref: { ...entry.ref, fileId: "renamed", version: "new" },
  }));
  const ui = mount({
    operation: {
      operationId: "a".repeat(64),
      ref: entry.ref,
      completion: new Promise<never>(() => {}),
    },
    read: vi.fn(async () => ({ code: "read_ref_conflict", committed: false })),
    reconcile,
  });
  await flush();
  ui.setEntry({ ...entry, ref: { ...entry.ref, fileId: "new-view", version: "new-view" } });
  await flush();
  const button = ui.all().find((item) => ui.text(item) === "local_metadata.reconcile");
  expect(button?.props.disabled).toBe(false);
  const handler = button?.props.onClick;
  if (typeof handler !== "function") throw new Error("missing reconcile");
  await handler();
  await flush();
  expect(reconcile).toHaveBeenCalledWith("a".repeat(64));
  expect(ui.onClose).toHaveBeenCalledOnce();
});

it("clears A recovery names immediately when the view changes to B even while its read hangs", async () => {
  const save = vi.fn(async () => ({
    committed: true,
    code: "durability_uncertain",
    refresh: "complete",
    recoveryName: "A-backup.mp3",
    residualNames: ["A-work.mp3"],
  }));
  const read = vi
    .fn()
    .mockResolvedValueOnce(readResult)
    .mockReturnValue(new Promise(() => undefined));
  const ui = mount({ read, save });
  vi.stubGlobal("window", { confirm: () => true });
  await flush();
  await submit(ui);
  await flush();
  expect(ui.text(ui.root)).toContain("A-backup.mp3");
  ui.setEntry({
    ...entry,
    relativePath: "B.mp3",
    ref: { ...entry.ref, relativePath: "B.mp3", fileId: "B" },
  });
  await flush();
  expect(ui.all().some((item) => item.props.value === "B.mp3")).toBe(true);
  expect(ui.text(ui.root)).not.toContain("A-backup.mp3");
  expect(ui.text(ui.root)).not.toContain("A-work.mp3");
});

it("does not revive the old baseline when a pending read returns after save completion", async () => {
  let read!: (value: MetadataResult) => void;
  let saved!: (value: MetadataResult) => void;
  const reading = new Promise<MetadataResult>((resolve) => {
    read = resolve;
  });
  const saving = new Promise<MetadataResult>((resolve) => {
    saved = resolve;
  });
  const session = new LocalMetadataSession({
    access: () => ({
      current: () => true,
      read: () => reading,
      save: () => saving,
      cancel: async () => ({ code: "ok", committed: false }),
    }),
    blockAudio: () => () => {},
    refreshLibrary: async () => {},
  });
  cleanups.push(() => session.dispose());
  const running = session.save(entry.ref, "sha", {
    Title: "new",
    Artists: null,
    Album: null,
    AlbumArtists: null,
    Comment: null,
    Lyrics: null,
    Pictures: null,
  });
  const ui = mount(session);
  await flush();
  saved({
    code: "ok",
    committed: true,
    ref: { ...entry.ref, fileId: "c".repeat(64), version: "d".repeat(64) },
  });
  await running;
  await flush();
  expect(ui.onClose).toHaveBeenCalledOnce();
  read(readResult);
  await flush();
  expect(
    ui.all().find((item) => item.tag === "button" && item.props.type === "submit")?.props.disabled,
  ).toBe(true);
});

it.each([false, true])(
  "observes late native completion after the first save wait, moved view: %s",
  async (moveView) => {
    vi.useFakeTimers();
    let finish!: (value: MetadataResult) => void;
    const native = new Promise<MetadataResult>((resolve) => {
      finish = resolve;
    });
    const release = vi.fn();
    const session = new LocalMetadataSession({
      access: (ref) => ({
        current: () => true,
        read: async () => ({
          ...readResult,
          ref,
          info: { ...entry.metadata, Title: ref.relativePath },
        }),
        save: () => native,
        cancel: async () => ({ code: "ok", committed: false }),
      }),
      blockAudio: () => release,
      refreshLibrary: async () => {},
    });
    cleanups.push(() => session.dispose());
    const ui = mount(session);
    vi.stubGlobal("window", { confirm: () => true });
    await flush();
    const firstWait = submit(ui);
    await vi.advanceTimersByTimeAsync(35_000);
    await firstWait;
    expect(ui.text(ui.root)).toContain("local_metadata.pending");
    if (moveView) {
      ui.setEntry({
        ...entry,
        relativePath: "B.mp3",
        ref: { ...entry.ref, relativePath: "B.mp3", fileId: "B" },
      });
      await flush();
    }
    finish({
      code: "ok",
      committed: true,
      ref: { ...entry.ref, fileId: "c".repeat(64), version: "d".repeat(64) },
    });
    await flush();
    expect(release).toHaveBeenCalledOnce();
    expect(ui.onClose).toHaveBeenCalledTimes(moveView ? 0 : 1);
    expect(ui.text(ui.root)).not.toContain("local_metadata.pending");
  },
);

const matchOption = {
  id: "song:42",
  platform: "a",
  title: "matched title",
  artists: ["matched artist"],
  album: "matched album",
  comment: "alias",
  cover: "",
};
const matchResources = {
  lyrics: "matched lyric",
  picture: { MIME: "image/png", Type: 3, Description: "", Data: "aW1hZ2U=" },
};
function matchSession() {
  return Vue.reactive({
    operation: undefined,
    ownsReference: vi.fn(() => true),
    read: vi.fn(async () => readResult),
    save: vi.fn(async () => ({ code: "ok", committed: false, refresh: "not_required" })),
    reconcile: vi.fn(),
  });
}
function deferredMatch<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
function click(ui: ReturnType<typeof mount>, label: string) {
  const button = ui.all().find((item) => item.tag === "button" && ui.text(item).includes(label));
  if (!button) throw new Error(`Missing button ${label}`);
  return (button.props.onClick as () => Promise<void> | void)();
}
function titleValue(ui: ReturnType<typeof mount>) {
  return ui.all().find((item) => item.tag === "input" && item.props["onUpdate:modelValue"])?.value;
}
function changePlatform(ui: ReturnType<typeof mount>, platform: string) {
  const control = ui.all().find((item) => item.props["aria-label"] === "common.platform");
  const update = control?.props["onUpdate:value"];
  if (typeof update !== "function") throw new Error("Missing platform select");
  update(platform);
}

describe("MygoSongInfoEditor online selection", () => {
  it("requires manual candidate selection, keeps it editable, and saves through the SHA transaction", async () => {
    const session = matchSession();
    const second = { ...matchOption, id: "other", title: "second candidate" };
    const api = {
      search: vi.fn(async () => [matchOption, second]),
      loadResources: vi.fn(async () => matchResources),
    };
    const ui = mount(session, api);
    await flush();
    await click(ui, "modal.auto_match_tag");
    await flush();
    expect(api.loadResources).not.toHaveBeenCalled();
    expect(titleValue(ui)).toBe("old");
    expect(ui.text(ui.root)).toContain("second candidate");
    await click(ui, "second candidate");
    await flush();
    expect(api.loadResources).toHaveBeenCalledExactlyOnceWith(second, expect.any(AbortSignal));
    expect(titleValue(ui)).toBe(second.title);
    expect(session.save).not.toHaveBeenCalled();
    edit(ui, "user corrected");
    await submit(ui);
    expect(session.save).toHaveBeenCalledWith(
      entry.ref,
      "sha",
      expect.objectContaining({
        Title: "user corrected",
        Lyrics: "matched lyric",
        Pictures: [matchResources.picture],
      }),
    );
  });

  it("dismisses search results without modifying the form or saving", async () => {
    const session = matchSession();
    const api = {
      search: vi.fn(async () => [matchOption]),
      loadResources: vi.fn(async () => matchResources),
    };
    const ui = mount(session, api);
    await flush();
    await click(ui, "modal.auto_match_tag");
    await flush();
    const close = ui.all().find((item) => item.props["aria-label"] === "common.close");
    expect(close?.props.type).toBe("button");
    const dismiss = close?.props.onClick;
    if (typeof dismiss !== "function") throw new Error("Missing search result close button");
    dismiss();
    await flush();
    expect(ui.all().some((item) => item.props.class === "match-results")).toBe(false);
    expect(titleValue(ui)).toBe("old");
    expect(api.loadResources).not.toHaveBeenCalled();
    expect(session.save).not.toHaveBeenCalled();
  });

  it("cancels pending search without applying or saving and prevents duplicate clicks", async () => {
    const gate = deferredMatch<(typeof matchOption)[]>();
    const session = matchSession();
    const api = {
      search: vi.fn(() => gate.promise),
      loadResources: vi.fn(async () => matchResources),
    };
    const ui = mount(session, api);
    await flush();
    const pending = click(ui, "modal.auto_match_tag");
    await click(ui, "modal.auto_match_tag");
    await click(ui, "common.cancel");
    gate.resolve([matchOption]);
    await pending;
    await flush();
    expect(api.search).toHaveBeenCalledTimes(1);
    expect(api.loadResources).not.toHaveBeenCalled();
    expect(titleValue(ui)).toBe("old");
    expect(session.save).not.toHaveBeenCalled();
    expect(ui.text(ui.root)).not.toContain("matched title");
  });

  it.each(["owner", "entry", "ref", "grant", "close", "platform"])(
    "rejects resource response after %s changes",
    async (kind) => {
      const gate = deferredMatch<typeof matchResources>();
      const session = matchSession();
      const api = {
        search: vi.fn(async () => [matchOption]),
        loadResources: vi.fn(() => gate.promise),
      };
      const ui = mount(session, api);
      await flush();
      await click(ui, "modal.auto_match_tag");
      await flush();
      const pending = click(ui, "matched title");
      await flush();
      if (kind === "owner") ui.setSession(matchSession());
      if (kind === "entry") ui.setEntry({ ...entry });
      if (kind === "ref") ui.setEntry({ ...entry, ref: { ...entry.ref, version: "two" } });
      if (kind === "grant") session.ownsReference.mockReturnValue(false);
      if (kind === "close") await click(ui, "common.cancel");
      if (kind === "platform") changePlatform(ui, "b");
      await flush();
      gate.resolve(matchResources);
      await pending;
      await flush();
      expect(titleValue(ui)).toBe("old");
      expect(session.save).not.toHaveBeenCalled();
    },
  );

  it("aborts a platform search, clears candidates and ignores its late reply", async () => {
    const gate = deferredMatch<(typeof matchOption)[]>();
    const api = {
      search: vi.fn<MetadataMatchAPI["search"]>(() => gate.promise),
      loadResources: vi.fn(async () => matchResources),
    };
    const ui = mount(matchSession(), api);
    await flush();
    const pending = click(ui, "modal.auto_match_tag");
    changePlatform(ui, "b");
    expect(api.search.mock.calls[0][1].aborted).toBe(true);
    gate.resolve([matchOption]);
    await pending;
    await flush();
    expect(ui.text(ui.root)).not.toContain("matched title");
    expect(api.loadResources).not.toHaveBeenCalled();
  });

  it("keeps existing form and cover when detail request fails", async () => {
    const session = matchSession();
    const api = {
      search: vi.fn(async () => [matchOption]),
      loadResources: vi.fn(async () => {
        throw new Error("cover failed");
      }),
    };
    const ui = mount(session, api);
    await flush();
    edit(ui, "user edit");
    await click(ui, "modal.auto_match_tag");
    await flush();
    await click(ui, "matched title");
    await flush();
    expect(titleValue(ui)).toBe("user edit");
    expect(ui.all().find((item) => item.tag === "img")?.props.src).toBe("/images/song.jpg?asset");
    expect(ui.text(ui.root)).toContain("message.match_fail");
    expect(session.save).not.toHaveBeenCalled();
  });

  it("preserves existing optional fields when the selected platform lacks them", async () => {
    const session = matchSession();
    session.read.mockResolvedValueOnce({
      ...readResult,
      info: { ...entry.metadata, Comment: "local comment", Lyrics: "local lyrics" },
    });
    const ui = mount(session, {
      search: async () => [
        { ...matchOption, title: "selected", artists: [], album: "", comment: undefined },
      ],
      loadResources: async () => ({}),
    });
    await flush();
    await click(ui, "modal.auto_match_tag");
    await flush();
    await click(ui, "selected");
    await submit(ui);
    expect(session.save).toHaveBeenCalledWith(
      entry.ref,
      "sha",
      expect.objectContaining({
        Title: "selected",
        Comment: null,
        Lyrics: null,
        Pictures: null,
      }),
    );
  });

  it("disables matching with no accessible platform and displays login feedback", async () => {
    const api = { search: vi.fn(async () => []), loadResources: vi.fn(async () => matchResources) };
    const ui = mount(matchSession(), api);
    ui.platforms.options = [];
    ui.platforms.loginRequired = true;
    await flush();
    const button = ui
      .all()
      .find((item) => item.tag === "button" && ui.text(item).includes("modal.auto_match_tag"));
    expect(button?.props.disabled).toBe(true);
    expect(ui.text(ui.root)).toContain("message.login_required");
    await click(ui, "modal.auto_match_tag");
    expect(api.search).not.toHaveBeenCalled();
  });
});

it.each([
  { input: "solo artist", expected: ["solo artist"] },
  { input: "one / two", expected: ["one / two"] },
  {
    input: [
      { id: "first", name: "first artist" },
      { id: "second", name: "second artist" },
    ],
    expected: ["first artist", "second artist"],
  },
])(
  "preserves normalized artist $input through HE-Music selection and save patch",
  async ({ input, expected }) => {
    matchRequests.mockReset();
    matchRequests.mockImplementation(async (request: { url: string }) => {
      if (request.url === "/v1/song/search")
        return {
          list: [
            {
              song: {
                id: "song:42",
                platform: "a",
                name: "selected song",
                artists: input,
                album: "matched album",
              },
            },
          ],
        };
      if (request.url === "/v1/song/lyric") return { lyric: "selected lyric" };
      throw new Error(`Unexpected route ${request.url}`);
    });
    const session = matchSession();
    const ui = mount(session, {
      ...createMetadataMatchAPI(),
      loadResources: createMetadataMatchResourceLoader(
        () => ({
          downloadLyric: false,
          downloadLyricTran: false,
          downloadLyricRoma: false,
        }),
        {
          platform: () => ({
            feature_support_flag: FeatureSupportFlag.GetSongLyric,
            image_sizes: [],
          }),
          token: () => "",
        },
      ),
    });
    await flush();
    await click(ui, "modal.auto_match_tag");
    await flush();
    expect(session.save).not.toHaveBeenCalled();
    await click(ui, "selected song");
    await flush();
    const artistInput = ui.all().filter((item) => item.tag === "input")[2];
    expect(artistInput.value).toBe(expected.join(", "));
    await submit(ui);
    expect(session.save).toHaveBeenCalledExactlyOnceWith(
      entry.ref,
      "sha",
      expect.objectContaining({
        Title: "selected song",
        Artists: expected,
        Lyrics: "selected lyric",
      }),
    );
  },
);
