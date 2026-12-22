// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent, h, KeepAlive, nextTick, ref } from "vue";
import { createMemoryHistory, createRouter, RouterView } from "vue-router";
import Playlist from "./playlist.vue";
import UserPlaylist from "./userplaylist.vue";
import Ranking from "./ranking.vue";

const mocks = vi.hoisted(() => ({
  playlistDetail: vi.fn(),
  playlistSongs: vi.fn(),
  getUserPlaylistDetail: vi.fn(),
  listUserPlaylistSongs: vi.fn(),
  getRanking: vi.fn(),
  updatePlayList: vi.fn(),
}));

vi.mock("@/api/playlist", () => ({
  playlistDetail: mocks.playlistDetail,
  playlistSongs: mocks.playlistSongs,
  getRanking: mocks.getRanking,
}));
vi.mock("@/api/userplaylist", () => ({
  getUserPlaylistDetail: mocks.getUserPlaylistDetail,
  listUserPlaylistSongs: mocks.listUserPlaylistSongs,
}));
vi.mock("@/core/playback/player", () => ({ usePlayer: () => mocks }));
vi.mock("@/stores", () => ({
  useDataStore: () => ({ userLikeData: { playlists: [] } }),
  usePlatformStore: () => ({ isFeatureSupport: () => false }),
  useStatusStore: () => ({ mainContentHeight: 800 }),
}));
vi.mock("@/composables/useMusicDetailLayout", () => ({
  useMusicDetailLayout: () => ({ isSmallScreen: ref(true), detailPageRef: ref(null) }),
}));
vi.mock("vue", async (original) => ({
  ...(await original<typeof import("vue")>()),
  Transition: {
    setup:
      (_, { slots }) =>
      () =>
        slots.default?.(),
  },
}));
vi.mock("vue-i18n", async (original) => ({
  ...(await original<typeof import("vue-i18n")>()),
  useI18n: () => ({ t: (key: string) => key, n: String }),
}));
vi.mock("@/components/Page/MobileMusicDetailHeader.vue", () => ({
  default: defineComponent({
    props: { title: String },
    emits: ["play"],
    setup(props, { emit }) {
      return () => h("button", { onClick: () => emit("play") }, props.title);
    },
  }),
}));
vi.mock("@/components/Page/AsyncContent.vue", () => ({
  default: defineComponent({
    setup:
      (_, { slots }) =>
      () =>
        h("div", slots.default?.()),
  }),
}));
vi.mock("@/components/List/SongList.vue", () => ({
  default: defineComponent({ render: () => null }),
}));
vi.mock("@/platform/gateway", () => ({ gatewayProxyUrl: (url: string) => url }));
vi.mock("@/utils/auth", () => ({}));
vi.mock("@/utils/modal", () => ({}));
vi.mock("@/utils/helper", () => ({}));
vi.mock("@/utils/meta", () => ({}));
vi.mock("@/api/platform", () => ({ FeatureSupportFlag: {} }));
vi.mock("@/api/source", () => ({}));

let unmount: (() => void) | undefined;

afterEach(() => {
  unmount?.();
  unmount = undefined;
  vi.useRealTimers();
  vi.resetAllMocks();
});

function listDetail(id: string) {
  return { id, name: id, platform: "qq", pic: "", songs: [{ id: `${id}-song` }] };
}

async function settle(ms = 0) {
  await vi.advanceTimersByTimeAsync(ms);
  await nextTick();
}

async function mountList(path: string) {
  vi.useFakeTimers();
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/", component: { render: () => h("p", "Home") } },
      { path: "/playlist", component: Playlist },
      { path: "/userplaylist", component: UserPlaylist },
      { path: "/ranking", component: Ranking },
    ],
  });
  await router.push(`${path}?id=first&platform=qq`);
  const app = createApp({
    render: () =>
      h(RouterView, null, {
        default: ({ Component }) => h(KeepAlive, null, [Component]),
      }),
  });
  // Child presentation is unrelated to the routed views' request lifecycle.
  for (const tag of [
    "SvgIcon",
    "n-button",
    "n-collapse-transition",
    "n-dropdown",
    "n-ellipsis",
    "n-empty",
    "n-flex",
    "n-h2",
    "n-icon",
    "n-image",
    "n-input",
    "n-skeleton",
    "n-spin",
    "n-tag",
    "n-text",
  ]) {
    app.component(tag, { render: () => null });
  }
  const container = document.createElement("div");
  app.use(router).mount(container);
  unmount = () => app.unmount();
  await settle();
  return { router, container };
}

function clickPlay(container: HTMLElement) {
  const button = container.querySelector("button");
  if (!button) throw new Error("List play button is not mounted");
  button.click();
}

describe("routed list playback", () => {
  it.each([
    ["/playlist", mocks.playlistDetail, mocks.playlistSongs, 2],
    ["/userplaylist", mocks.getUserPlaylistDetail, mocks.listUserPlaylistSongs, 1],
  ] as const)(
    "%s ignores a late page after changing lists",
    async (path, detail, songs, pageArg) => {
      type Page = { list: { id: string }[]; has_more: boolean };
      let resolveOldPage!: (value: Page) => void;
      const oldPage = new Promise<Page>((resolve) => (resolveOldPage = resolve));
      detail.mockImplementation(async (id: string) => listDetail(id));
      songs.mockImplementation(async (id: string, ...args: unknown[]) => {
        if (id === "first" && args[pageArg - 1] === 2) return oldPage;
        return { list: listDetail(id).songs, has_more: id === "first" };
      });
      const { router, container } = await mountList(path);
      clickPlay(container);
      await settle(300);
      expect(songs.mock.lastCall?.[pageArg]).toBe(2);

      await router.push(`${path}?id=second&platform=qq`);
      await settle();
      resolveOldPage({ list: [{ id: "late" }], has_more: false });
      await settle();
      expect(mocks.updatePlayList).not.toHaveBeenCalled();

      clickPlay(container);
      await settle(300);
      expect(mocks.updatePlayList).toHaveBeenCalledTimes(1);
      expect(mocks.updatePlayList.mock.lastCall?.[0]).toEqual([{ id: "second-song" }]);
    },
  );

  it("keeps the current ranking when a previous ranking request finishes late", async () => {
    let completeFirst!: (detail: ReturnType<typeof listDetail> & { has_more: boolean }) => void;
    const first = new Promise<ReturnType<typeof listDetail> & { has_more: boolean }>((resolve) => {
      completeFirst = resolve;
    });
    mocks.getRanking.mockImplementation(async (id: string) =>
      id === "first" ? first : { ...listDetail(id), has_more: false },
    );
    const { router, container } = await mountList("/ranking");
    expect(mocks.getRanking.mock.lastCall?.[0]).toBe("first");
    await router.push("/ranking?id=second&platform=qq");
    await settle();
    completeFirst({ ...listDetail("first"), has_more: false });
    await settle();

    clickPlay(container);
    await settle(300);
    expect(mocks.updatePlayList).toHaveBeenCalledTimes(1);
    expect(mocks.updatePlayList.mock.lastCall?.[0]).toEqual([{ id: "second-song" }]);
  });

  it.each(["/", "/ranking?id=second&platform=qq"])(
    "drops a queued ranking play when navigating to %s",
    async (destination) => {
      mocks.getRanking.mockImplementation(async (id: string) => ({
        ...listDetail(id),
        has_more: false,
      }));
      const { router, container } = await mountList("/ranking");
      clickPlay(container);
      await router.push(destination);
      await settle(300);
      expect(mocks.updatePlayList).not.toHaveBeenCalled();

      if (destination === "/") {
        await router.push("/ranking?id=second&platform=qq");
        await settle();
      }
      clickPlay(container);
      await settle(300);
      expect(mocks.updatePlayList).toHaveBeenCalledTimes(1);
      expect(mocks.updatePlayList.mock.lastCall?.[0]).toEqual([{ id: "second-song" }]);
    },
  );
});
