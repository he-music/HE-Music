import { expect, it, vi } from "vitest";
import { ref } from "vue";
import { flushSfcHost, mountProductionSfc } from "@/test/productionSfc";
import type { SongInfo } from "@/types/main.hemusic";
import { hasLyricText, parseSongLyric } from "@/utils/lyric";
import { manualLyricKey, manualLyricKeys } from "@/utils/manualLyricRecord";

it("只在本地歌曲主动提交时查询，并在预览后确认应用", async () => {
  const target: SongInfo = {
    id: "mygo-local:file",
    platform: "local",
    path: "album/song.flac",
    name: "歌名",
    artists: "AC/DC / 歌手",
    album: "专辑",
    duration: 30,
    subtitle: "",
    mv_id: "",
    links: [],
    cover: "",
  };
  const candidate = { id: "candidate", platform: "kugou", name: "歌名" };
  const lyric = { ...candidate, lyric: "[00:00.00]歌词", trans: "", roma: "" };
  const search = vi.fn().mockResolvedValue([candidate]);
  const preview = vi.fn().mockResolvedValue(lyric);
  const save = vi.fn().mockResolvedValue(undefined);
  const reload = vi.fn();
  const onClose = vi.fn();
  vi.stubGlobal("window", { $message: { success: vi.fn(), error: vi.fn() } });
  const host = mountProductionSfc(
    new URL("./LyricSearch.vue", import.meta.url),
    {
      "vue-i18n": { useI18n: () => ({ t: (key: string) => key }) },
      "@/api/lyrics": { searchLyricCandidates: search, getLyricCandidate: preview },
      "@/stores/music": { useMusicStore: () => ({ playSong: target }) },
      "@/composables/useManualLyricActions": {
        useLyricSearchPlatforms: () => ref([{ id: "kugou", name: "酷狗" }]),
      },
      "@/utils/time": { secondsToTime: vi.fn() },
      "@/utils/lyric": { hasLyricText, parseSongLyric },
      "@/core/playback/lyricManager": { default: { saveManualLyric: save } },
      "@/utils/manualLyricRecord": { manualLyricKey, manualLyricKeys },
      "@/core/playback/player": { usePlayer: () => ({ reloadTrackLyrics: reload }) },
      "./LyricTimingPreview.vue": { default: { render: () => null } },
    },
    ["NSelect", "NInput", "NButton", "NSpin"],
    "",
    { target, onClose },
  );

  try {
    expect(search).not.toHaveBeenCalled();
    const submit = host.all().find((node) => node.tag === "form")?.props.onSubmit;
    if (typeof submit !== "function") throw new Error("未找到歌词搜索表单");
    submit({ preventDefault: vi.fn() });
    await flushSfcHost();
    expect(search).toHaveBeenCalledWith(
      {
        platform: "kugou",
        name: "歌名",
        artist_names: ["AC/DC", "歌手"],
        album_name: "专辑",
        duration: 30,
      },
      expect.any(AbortSignal),
    );
    const select = host.all().find((node) => node.props.class === "candidate")?.props.onClick;
    if (typeof select !== "function") throw new Error("未找到候选歌词");
    await select();
    await flushSfcHost();
    expect(preview).toHaveBeenCalledWith(candidate, expect.any(AbortSignal));
    expect(save).not.toHaveBeenCalled();

    const apply = host
      .all()
      .find((node) => node.props.type === "primary" && !node.props["attr-type"]);
    const applyClick = apply?.props.onClick;
    if (typeof applyClick !== "function") throw new Error("未找到应用歌词按钮");
    expect(apply?.props.disabled).toBe(false);
    await applyClick();
    expect(save).toHaveBeenCalledWith(manualLyricKeys(target), lyric);
    expect(reload).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
  } finally {
    host.close();
    vi.unstubAllGlobals();
  }
});
