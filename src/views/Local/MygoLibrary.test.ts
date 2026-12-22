import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import * as Vue from "vue";
import { compileScript, parse } from "vue/compiler-sfc";
import ts from "typescript";
import { FilesSession, filesSession } from "@/platform/filesSession";
import { localFilesSession } from "@/platform/library/localFilesSession";
import type { PlatformFiles } from "@/platform/files";
import type { ScanEntry } from "@/platform/mygo.bindings";
import * as recoveryModule from "@/platform/library/libraryDirectoryRecovery";
import * as songRowsModule from "@/platform/library/librarySongRows";
import { groupLibraryFolders } from "./libraryFolders";
import * as VueRouter from "vue-router";
import { useSongSearch } from "@/composables/useSongSearch";
import { useLibrarySync } from "@/composables/useLibrarySync";
import { createSfcHostNode as node, type SfcHostNode as Element } from "@/test/productionSfc";

const play = vi.fn();
const open = vi.fn();
const manage = vi.fn();
const batch = vi.fn();
const settings = Vue.reactive({
  localFilesPath: ["/synthetic/remembered"],
  showDefaultLocalPath: true,
  showLocalCover: true,
  useKeepAlive: true,
  routeAnimation: "none",
});
const cleanups: Array<() => void> = [];
const flush = async () => {
  for (let n = 0; n < 30; n++) await Promise.resolve();
  await Vue.nextTick();
};

async function mount() {
  const pass = Vue.defineComponent({
    setup(_props, { attrs, slots }) {
      return () => Vue.h("stub", attrs, slots.default?.());
    },
  });
  const modules: Record<string, unknown> = {
    vue: {
      ...Vue,
      Transition: Vue.defineComponent({
        inheritAttrs: false,
        setup:
          (_props, { slots }) =>
          () =>
            slots.default?.(),
      }),
    },
    "vue-router": VueRouter,
    "@/composables/useSongSearch": { useSongSearch },
    "@/composables/useLibrarySync": { useLibrarySync },
    "@/components/List/SongList.vue": {
      default: Vue.defineComponent({
        props: ["data", "loading", "hiddenCover", "hiddenSize"],
        setup(props: { data?: unknown[] }, { slots }) {
          return () =>
            Vue.h(
              "song-list",
              { ...props },
              props.data?.flatMap((song) => slots.details?.({ song }) ?? []),
            );
        },
      }),
    },
    "@/utils/helper": { renderIcon: () => () => null },
    "vue-i18n": { useI18n: () => ({ t: (key: string) => key }) },
    "@/platform/filesSession": { filesSession },
    "@/platform/library/localFilesSession": { localFilesSession },
    "@/components/Local/LocalScanIssues.vue": {
      default: Vue.defineComponent({ render: () => Vue.h("scan-issues") }),
    },
    "@/platform/library/libraryDirectoryRecovery": recoveryModule,
    "@/platform/library/librarySongRows": songRowsModule,
    "./libraryFolders": { groupLibraryFolders },
    "@/stores": { useSettingStore: () => settings },
    "@/utils/modal": { openLocalMusicDirectoryModal: manage, openBatchList: batch },
    "@/utils/openAudioFiles": { openAudioFiles: open },
    "@/core/playback/player": { usePlayer: () => ({ updatePlayList: play }) },
  };
  const compile = (path: string) => {
    const { descriptor } = parse(readFileSync(new URL(path, import.meta.url), "utf8"));
    const script = compileScript(descriptor, { id: path, inlineTemplate: true });
    const compiled = ts.transpileModule(script.content, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: false,
      },
    }).outputText;
    const exports: { default?: Vue.Component } = {};
    new Function("require", "exports", compiled)((name: string) => {
      if (!(name in modules)) throw new Error(`Unexpected local library import ${name}`);
      return modules[name];
    }, exports);
    if (!exports.default) throw new Error(`Missing compiled component ${path}`);
    return exports.default;
  };
  modules["@/components/Local/LocalLibrarySongList.vue"] = {
    default: compile("../../components/Local/LocalLibrarySongList.vue"),
  };
  modules["@/components/Page/PageTabs.vue"] = {
    default: compile("../../components/Page/PageTabs.vue"),
  };
  const renderer = Vue.createRenderer<Element, Element>({
    createElement: (tag) => node(tag),
    createText: (text) => node("text", text),
    createComment: (text) => node("comment", text),
    insert(child, parent, anchor) {
      if (child.parent) {
        const old = child.parent.children.indexOf(child);
        if (old >= 0) child.parent.children.splice(old, 1);
      }
      const index = anchor ? parent.children.indexOf(anchor) : -1;
      parent.children.splice(index < 0 ? parent.children.length : index, 0, child);
      child.parent = parent;
    },
    remove(child) {
      const index = child.parent?.children.indexOf(child) ?? -1;
      if (index >= 0) child.parent?.children.splice(index, 1);
      child.parent = null;
    },
    setText: (target, text) => {
      target.text = text;
    },
    setElementText: (target, text) => {
      target.text = text;
      target.children = [];
    },
    patchProp: (target, key, _old, value) => {
      target.props[key] = value;
    },
    parentNode: (target) => target.parent,
    nextSibling(target) {
      const siblings = target.parent?.children ?? [];
      return siblings[siblings.indexOf(target) + 1] ?? null;
    },
  });
  const root = node("root");
  const group = (tag: string) =>
    Vue.defineComponent({
      props: ["data", "loading"],
      setup: (props) => () => Vue.h(tag, { ...props }),
    });
  const router = VueRouter.createRouter({
    history: VueRouter.createMemoryHistory(),
    routes: [
      {
        path: "/local",
        component: compile("./MygoLibrary.vue"),
        children: [
          { path: "songs", name: "local-songs", component: compile("./song.vue") },
          { path: "artists", name: "local-artists", component: group("artist-view") },
          { path: "albums", name: "local-albums", component: group("album-view") },
          { path: "folders", name: "local-folders", component: compile("./folders.vue") },
        ],
      },
    ],
  });
  await router.push("/local/songs");
  const app = renderer.createApp({ render: () => Vue.h(VueRouter.RouterView) });
  app.use(router);
  app.component(
    "SongList",
    (modules["@/components/List/SongList.vue"] as { default: Vue.Component }).default,
  );
  for (const name of [
    "NFlex",
    "NButton",
    "NText",
    "NP",
    "NAlert",
    "NEmpty",
    "NEllipsis",
    "NSelect",
    "NInput",
    "NDropdown",
    "NNumberAnimation",
    "NTabs",
    "NTab",
    "SvgIcon",
  ])
    app.component(name, pass);
  app.mount(root);
  cleanups.push(() => app.unmount());
  const all = (target = root): Element[] => [
    target,
    ...target.children.flatMap((child) => all(child)),
  ];
  return { all, close: () => app.unmount(), router };
}

const entry: ScanEntry = {
  ref: { grantToken: "grant", fileId: "file", version: "version", relativePath: "song.mp3" },
  relativePath: "song.mp3",
  filename: "song.mp3",
  size: 10,
  metadata: {
    Container: "MP3",
    Title: "中文标题",
    Artists: ["甲", "乙"],
    Album: "专辑",
    AlbumArtists: [],
    Comment: "",
    Lyrics: "",
    Pictures: [],
    PicturesLoaded: false,
    DurationSeconds: 42,
    BitrateKbps: 128,
    SampleRateHz: 44100,
    Channels: 2,
    BitsPerSample: 0,
    Codec: "mp3",
  },
};
afterEach(async () => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
  await filesSession.value?.dispose();
  vi.clearAllMocks();
  settings.localFilesPath = ["/synthetic/remembered"];
  settings.showLocalCover = true;
  settings.showDefaultLocalPath = true;
  vi.useRealTimers();
});

it("the real local library template manages grants, scans transient rows and clears them on revoke", async () => {
  vi.useFakeTimers();
  const copy: ScanEntry = {
    ...entry,
    ref: { ...entry.ref, fileId: "copy", relativePath: "Nested/copy.mp3" },
    relativePath: "Nested/copy.mp3",
    filename: "copy.mp3",
  };
  const provider: PlatformFiles = {
    begin: vi.fn(async () => ({ epoch: 1 })),
    chooseDirectory: vi.fn<PlatformFiles["chooseDirectory"]>(async () => ({
      status: "selected",
      grant: { token: "grant", epoch: 1, displayPath: "/fixture" },
      relation: "",
      existingToken: "",
    })),
    revokeDirectory: vi.fn(async () => {}),
    defaultDirectory: vi.fn(async () => ({
      kind: "music" as const,
      displayPath: "/fixture",
      authorized: false,
    })),
    importSettings: vi.fn(),
    exportSettings: vi.fn(),
    teardown: vi.fn(async () => {}),
    startScan: vi.fn(async () => ({ operationId: "job" })),
    readScanPage: vi.fn(async () => ({
      operationId: "job",
      entries: [copy, entry],
      issues: [],
      nextCursor: "1",
      done: true,
    })),
    cancelFileOperation: vi.fn(async () => {}),
    readLibraryDigest: vi.fn(async (_epoch, ref) => (ref.fileId === "other" ? "other" : "same")),
    readMetadata: vi.fn(),
    saveMetadata: vi.fn(),
    cancelMetadata: vi.fn(),
  };
  const files = new FilesSession(provider, { blockAudio: () => () => {} });
  await files.start();
  const view = await mount();
  expect(view.all().some((element) => element.text === "/synthetic/remembered")).toBe(false);
  const tabs = () => view.all().find((element) => element.props.type === "bar");
  expect(tabs()?.props.value).toBe("local-songs");
  expect(view.all().find((element) => element.props.name === "local-artists")?.props.disabled).toBe(
    true,
  );
  const scanButton = () =>
    view.all().find((element) => element.props["data-library-action"] === "scan");
  expect(scanButton()?.props.disabled).toBe(true);
  const options = view.all().find((element) => Array.isArray(element.props.options))?.props.options;
  if (!Array.isArray(options)) throw new Error("Missing directory menu");
  options.find((option) => option.key === "open-audio").props.onClick();
  expect(open).toHaveBeenCalledExactlyOnceWith("message.audio_open_failed");
  options.find((option) => option.key === "folder").props.onClick();
  expect(manage).toHaveBeenCalledOnce();
  await files.chooseDirectory();
  settings.localFilesPath = ["/fixture"];
  await flush();
  expect(scanButton()?.props.disabled).toBe(false);
  const scanClick = scanButton()?.props.onClick;
  if (typeof scanClick !== "function") throw new Error("Missing scan action");
  scanClick();
  await flush();
  const table = view.all().find((element) => element.tag === "song-list");
  expect(table?.props.data).toMatchObject([
    {
      id: "mygo-local:path:%2Ffixture/song.mp3",
      name: "中文标题",
      artists: "甲 / 乙",
      duration: 42,
    },
  ]);
  expect(localFilesSession.value?.entries.value).toHaveLength(2);
  expect(JSON.stringify(table?.props.data)).not.toContain("grantToken");
  expect(table?.props.hiddenCover).toBe(false);
  expect(table?.props.hiddenSize).toBe(false);
  expect(table && view.all(table).some((element) => element.text === "MP3 128 kbps")).toBe(true);
  settings.showLocalCover = false;
  await flush();
  expect(view.all().find((element) => element.tag === "song-list")?.props.hiddenCover).toBe(true);
  settings.showLocalCover = true;
  await flush();
  expect(view.all().some((element) => element.tag === "n-data-table")).toBe(false);
  expect(view.all().some((element) => element.text === "local.scan_supported")).toBe(false);
  const other: ScanEntry = {
    ...entry,
    ref: { ...entry.ref, fileId: "other", relativePath: "Nested/other.mp3" },
    relativePath: "Nested/other.mp3",
    filename: "other.mp3",
    metadata: { ...entry.metadata, Title: "Other", Artists: ["Gamma"], Album: "Other album" },
  };
  const readPage = provider.readScanPage;
  if (!readPage) throw new Error("Missing scan provider");
  vi.mocked(readPage).mockResolvedValueOnce({
    operationId: "job",
    entries: [entry, other],
    issues: [],
    nextCursor: "2",
    done: true,
  });
  await localFilesSession.value?.scan();
  await flush();
  const allRows = view.all().find((element) => element.tag === "song-list")?.props.data;
  if (!Array.isArray(allRows)) throw new Error("Missing complete library rows");
  expect(allRows).toHaveLength(2);
  const filter = view.all().find((element) => "data-library-filter" in element.props);
  const updateFilter = filter?.props["onUpdate:value"];
  if (typeof updateFilter !== "function") throw new Error("Missing library filter");
  for (const search of ["other", "gamma", "OTHER ALBUM", "gama"]) {
    updateFilter(search);
    await vi.advanceTimersByTimeAsync(300);
    await flush();
    const filtered = view.all().find((element) => element.tag === "song-list")?.props.data;
    expect(filtered).toEqual([allRows[1]]);
    if (!Array.isArray(filtered)) throw new Error("Missing filtered rows");
    expect(filtered[0]).toBe(allRows[1]);
  }
  const playFiltered = view
    .all()
    .find((element) => element.props["data-library-action"] === "play-filtered");
  if (typeof playFiltered?.props.onClick !== "function")
    throw new Error("Missing filtered playback");
  playFiltered.props.onClick();
  expect(play).toHaveBeenCalledWith([allRows[1]], allRows[1]);
  const filteredOptions = view.all().find((element) => Array.isArray(element.props.options))
    ?.props.options;
  if (!Array.isArray(filteredOptions)) throw new Error("Missing filtered batch menu");
  filteredOptions.find((option) => option.key === "batch").props.onClick();
  expect(batch).toHaveBeenCalledWith([allRows[1]], true);
  updateFilter("");
  await flush();
  expect(view.all().find((element) => element.tag === "song-list")?.props.data).toBe(allRows);
  for (const [name, tag] of [
    ["local-artists", "artist-view"],
    ["local-albums", "album-view"],
  ]) {
    const selectTab = tabs()?.props["onUpdate:value"];
    if (typeof selectTab !== "function") throw new Error("Missing library tabs update handler");
    selectTab(name);
    await flush();
    expect(tabs()?.props.value).toBe(name);
    expect(view.all().find((element) => element.tag === tag)?.props.data).toBe(allRows);
  }
  await view.router.push({ name: "local-folders" });
  await flush();
  const folderPicker = () => view.all().find((element) => element.props.class === "folder-picker");
  const folderSongs = () => view.all().find((element) => element.tag === "song-list")?.props.data;
  expect(folderPicker()?.props.options).toEqual([
    { value: '["/fixture",""]', label: "/fixture" },
    { value: '["/fixture","Nested"]', label: "/fixture/Nested" },
  ]);
  expect(folderSongs()).toEqual([allRows[0]]);
  const updateFolder = folderPicker()?.props["onUpdate:value"];
  if (typeof updateFolder !== "function") throw new Error("Missing folder picker");
  updateFolder('["/fixture","Nested"]');
  await flush();
  expect(folderSongs()).toEqual([allRows[1]]);
  const selectedRows = folderSongs();
  if (!Array.isArray(selectedRows)) throw new Error("Missing folder songs");
  expect(selectedRows[0]).toBe(allRows[1]);
  playFiltered.props.onClick();
  expect(play).toHaveBeenLastCalledWith(selectedRows, allRows[1]);
  const folderMenu = view.all().find((element) => Array.isArray(element.props.options))
    ?.props.options;
  if (!Array.isArray(folderMenu)) throw new Error("Missing folder batch menu");
  folderMenu.find((option) => option.key === "batch").props.onClick();
  expect(batch).toHaveBeenLastCalledWith(selectedRows, true);
  updateFilter("中文标题");
  await vi.advanceTimersByTimeAsync(300);
  await flush();
  expect(folderPicker()?.props.options).toHaveLength(1);
  expect(folderSongs()).toEqual([allRows[0]]);
  updateFilter("");
  await flush();
  expect(folderSongs()).toEqual([allRows[1]]);
  await view.router.push({ name: "local-songs" });
  await flush();
  settings.localFilesPath = [];
  settings.showDefaultLocalPath = false;
  await flush();
  expect(view.all().find((element) => element.tag === "song-list")?.props.data).toEqual([]);
  settings.showDefaultLocalPath = true;
  await flush();
  vi.mocked(readPage).mockResolvedValueOnce({
    operationId: "job",
    entries: [entry],
    issues: [{ relativePath: "", code: "item-limit" }],
    nextCursor: "1",
    done: true,
  });
  await localFilesSession.value?.scan();
  await flush();
  expect(view.all().some((element) => element.tag === "scan-issues")).toBe(true);
  expect(localFilesSession.value?.issues.value).toMatchObject([{ code: "item-limit" }]);
  expect(view.all().find((element) => element.tag === "song-list")?.props.data).toMatchObject([
    { id: "mygo-local:path:%2Ffixture/song.mp3" },
  ]);
  await view.router.push({ name: "local-folders" });
  await flush();
  await files.revokeDirectory("grant");
  await flush();
  expect(folderPicker()).toBeUndefined();
  expect(folderSongs()).toEqual([]);
});
