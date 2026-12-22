import { useMusicStore, useSettingStore, useStatusStore } from "@/stores";
import { songLyric } from "@/api/song";
import { type SongLyric } from "@/types/lyric";
import { type LyricLine } from "@applemusic-like-lyrics/lyric";
import { hasLyricText, parseLineLyric, parseSongLyric, splitLocalLyrics } from "@/utils/lyric";
import { findLyricBoundary, getActiveLyricIndices } from "@/utils/lyric/timing";
import { nativeLocalEntry } from "@/platform/library/localFilesSession";
import { isCueTrack } from "@/platform/library/cueTracks";
import { filesSession } from "@/platform/filesSession";
import { readLocalLyrics, type LocalLyricSource } from "@/platform/localResource";
import { droppedAudioURL } from "@/platform/droppedAudio";
import type { ScanEntry } from "@/platform/mygo.bindings";
import type { LyricInfo } from "@/types/main.hemusic";
import { manualLyricKeys, type ManualLyricKeys } from "@/utils/manualLyricRecord";
import { manualLyrics } from "@/utils/manualLyrics";

class LyricManager {
  private lyricRequest = 0;
  private pendingManualWrite = Promise.resolve();

  private writeManual<T>(operation: () => Promise<T>) {
    const result = this.pendingManualWrite.then(operation);
    this.pendingManualWrite = result.then(
      () => {},
      () => {},
    );
    return result;
  }

  public async saveManualLyric({ key, legacyKey }: ManualLyricKeys, lyric: LyricInfo) {
    if (!hasLyricText(parseSongLyric(lyric))) throw new Error("歌词没有可用内容");
    const status = useStatusStore();
    await this.writeManual(async () => {
      await manualLyrics.save(key, lyric, legacyKey);
      delete status.manualLyricOffsets[key];
      if (legacyKey) delete status.manualLyricOffsets[legacyKey];
    });
  }

  public restoreDefaultLyric({ key, legacyKey }: ManualLyricKeys) {
    const status = useStatusStore();
    return this.writeManual(async () => {
      await manualLyrics.remove(key, legacyKey);
      delete status.manualLyricOffsets[key];
      if (legacyKey) delete status.manualLyricOffsets[legacyKey];
    });
  }

  public clearManualLyrics() {
    const status = useStatusStore();
    return this.writeManual(async () => {
      await manualLyrics.clear();
      status.manualLyricOffsets = {};
    });
  }
  /**
   * 重置当前歌曲的歌词数据
   * 包括清空歌词数据、重置歌词索引、关闭 TTMLL 歌词等
   */
  private resetSongLyric() {
    const musicStore = useMusicStore();
    const statusStore = useStatusStore();
    // 重置歌词数据
    statusStore.manualLyricTarget = null;
    musicStore.setSongLyric({}, true);
    // 重置歌词索引
    statusStore.lyricIndex = -1;
    statusStore.lyricLoading = false;
  }
  /**
   * 处理在线歌词
   * @param id 歌曲 ID
   * @param platform 平台
   * @returns 歌词数据
   */
  /** 预读不触碰当前歌词、加载状态或播放请求序号。 */
  public async previewLyric(
    id: string,
    platform: string,
    path: string | undefined,
    entry: ScanEntry | undefined,
    signal: AbortSignal,
  ) {
    const keys = manualLyricKeys({ id, platform, path });
    const manual = keys ? await this.readManualLyric(keys) : undefined;
    if (signal.aborted || manual) return manual;
    if (!path && !entry)
      return parseSongLyric(await songLyric(id, platform, { signal, skipErrorMessage: true }));
    return this.handleLocalLyric(
      path || entry?.relativePath || "",
      id,
      useSettingStore().localLyricPriority === "embedded" ? "embedded" : "sidecar",
      () => !signal.aborted,
      entry,
    );
  }

  private async handleOnlineLyric(id: string, platform: string): Promise<SongLyric> {
    return parseSongLyric(await songLyric(id, platform));
  }

  private async readManualLyric({
    key,
    legacyKey,
  }: ManualLyricKeys): Promise<SongLyric | undefined> {
    try {
      let writes: Promise<void>;
      let saved: LyricInfo | null;
      do {
        writes = this.pendingManualWrite;
        await writes;
        saved = await manualLyrics.get(key);
        if (
          !saved &&
          legacyKey &&
          (await manualLyrics.get(legacyKey)) &&
          writes === this.pendingManualWrite
        ) {
          const migration = this.migrateManualLyric(key, legacyKey);
          writes = this.pendingManualWrite;
          saved = await migration;
        }
      } while (writes !== this.pendingManualWrite);
      if (!saved) return;
      const data = parseSongLyric(saved);
      return hasLyricText(data) ? data : undefined;
    } catch {
      // 此浏览器的存储不可用时，仍可正常加载默认歌词。
      return undefined;
    }
  }

  private migrateManualLyric(key: string, legacyKey: string): Promise<LyricInfo | null> {
    return this.writeManual(async () => {
      // 排队期间可能已保存新歌词或恢复默认歌词，必须在写入队列内再读一次。
      const current = await manualLyrics.get(key);
      if (current) return current;
      const legacy = await manualLyrics.get(legacyKey);
      if (!legacy || !hasLyricText(parseSongLyric(legacy))) return null;

      const offsets = useStatusStore().manualLyricOffsets;
      const offset = offsets[legacyKey];
      if (offset !== undefined && offsets[key] === undefined) offsets[key] = offset;
      try {
        if (await manualLyrics.save(key, legacy, legacyKey)) delete offsets[legacyKey];
      } catch {
        // 写入失败时继续使用旧歌词，并保留可供下次重试的旧记录。
      }
      return legacy;
    });
  }
  /**
   * 处理本地歌词
   * @param path 本地歌词路径
   * @returns 歌词数据
   */
  private async handleLocalLyric(
    path: string,
    songID: string,
    preferred: LocalLyricSource,
    isCurrent: () => boolean,
    downloadedEntry?: ScanEntry,
  ): Promise<SongLyric> {
    // 整轨的旁挂歌词没有分轨映射，不能当作每首曲目从零开始的歌词。
    if (isCueTrack(songID)) return { lrcData: [], yrcData: [] };
    const fallback: LocalLyricSource = preferred === "embedded" ? "sidecar" : "embedded";
    try {
      const dropped = droppedAudioURL("lyrics", songID);
      if (dropped) {
        for (const source of [preferred, fallback]) {
          const response = await fetch(`${dropped}&source=${source}`, { credentials: "omit" });
          const text = response.ok ? await response.text() : "";
          if (!isCurrent()) break;
          const lines = parseLineLyric(splitLocalLyrics(text)).line;
          if (lines.some((line) => line.words.some((word) => word.word.trim()))) {
            return { lrcData: lines, yrcData: [] };
          }
        }
        return { lrcData: [], yrcData: [] };
      }
      const entry = downloadedEntry ?? nativeLocalEntry(songID);
      const owner = filesSession.value;
      if (
        !entry ||
        entry.relativePath !== path ||
        entry.ref.relativePath !== path ||
        !owner?.ready.value
      ) {
        return { lrcData: [], yrcData: [] };
      }
      const ref = { ...entry.ref };
      for (const source of [preferred, fallback]) {
        // 扫描标签只含歌词预览，播放时通过 HTTP 读取完整歌词。
        const lyric = await readLocalLyrics(entry, source);
        if (!isCurrent() || filesSession.value !== owner || !owner.ready.value) break;
        const current = downloadedEntry
          ? owner.libraryEntries.find(
              (item) => item.ref.fileId === ref.fileId && item.ref.grantToken === ref.grantToken,
            )
          : nativeLocalEntry(songID);
        if (
          !current ||
          current.relativePath !== path ||
          current.ref.grantToken !== ref.grantToken ||
          current.ref.relativePath !== ref.relativePath ||
          current.ref.fileId !== ref.fileId ||
          current.ref.version !== ref.version
        )
          break;

        const lines = parseLineLyric(splitLocalLyrics(lyric)).line;
        if (lines.some((line) => line.words.some((word) => word.word.trim()))) {
          return { lrcData: lines, yrcData: [] };
        }
      }
    } catch {
      return { lrcData: [], yrcData: [] };
    }
    return { lrcData: [], yrcData: [] };
  }
  /**
   * 处理歌词排除
   * @param lyricData 歌词数据
   * @returns 处理后的歌词数据
   */
  private handleLyricExclude(lyricData: SongLyric): SongLyric {
    const settingStore = useSettingStore();
    const { lyricsExcludeKeywords, lyricsExcludeRegexes } = settingStore;
    // 处理正则表达式
    const regexes = (lyricsExcludeRegexes || []).map((r: string) => new RegExp(r));
    /**
     * 判断歌词是否被排除
     * @param line 歌词行
     * @returns 是否被排除
     */
    const isExcluded = (line: LyricLine) => {
      const content = (line?.words || [])
        .map((w) => String(w.word || ""))
        .join("")
        .trim();
      if (!content) return true;
      return (
        (lyricsExcludeKeywords || []).some((k: string) => content.includes(k)) ||
        regexes.some((re) => re.test(content))
      );
    };
    /**
     * 过滤排除的歌词行
     * @param lines 歌词行数组
     * @returns 过滤后的歌词行数组
     */
    const filterLines = (lines: LyricLine[]) => (lines || []).filter((l) => !isExcluded(l));
    return {
      lrcData: filterLines(lyricData.lrcData || []),
      yrcData: filterLines(lyricData.yrcData || []),
    };
  }
  /**
   * 设置最终歌词
   * @param lyricData 歌词数据
   */
  private setFinalLyric(lyricData: SongLyric) {
    const musicStore = useMusicStore();
    const statusStore = useStatusStore();
    // 如果只有逐字歌词
    if (lyricData.lrcData.length === 0 && lyricData.yrcData.length > 0) {
      // 构成普通歌词
      lyricData.lrcData = lyricData.yrcData.map((line) => ({
        ...line,
        words: [
          {
            word: line.words?.map((w) => w.word)?.join("") || "",
            startTime: line.startTime || 0,
            endTime: line.endTime || 0,
            romanWord: line.words?.map((w) => w.romanWord)?.join("") || "",
          },
        ],
      }));
    }
    // 设置歌词
    musicStore.setSongLyric(lyricData, true);
    // 结束加载状态
    statusStore.lyricLoading = false;
  }
  /**
   * 处理歌词
   * @param id 歌曲 ID
   * @param platform 平台
   * @param path 本地歌词路径（可选）
   */
  public async handleLyric(
    id: string,
    platform: string,
    path?: string,
    downloadedEntry?: ScanEntry,
    isSourceCurrent?: () => boolean,
    showLoading = true,
  ) {
    const musicStore = useMusicStore();
    const statusStore = useStatusStore();
    const settingStore = useSettingStore();
    const requestId = ++this.lyricRequest;
    const isCurrent = () =>
      requestId === this.lyricRequest &&
      musicStore.playSong.id === id &&
      musicStore.playSong.platform === platform &&
      (!isSourceCurrent || isSourceCurrent());
    const manualKeys = manualLyricKeys({ id, platform, path });
    const isLocal = Boolean(path || downloadedEntry);
    try {
      // 歌词加载状态
      if (showLoading) statusStore.lyricLoading = true;
      const manualData = manualKeys ? await this.readManualLyric(manualKeys) : undefined;
      if (!isCurrent()) return;
      let lyricData: SongLyric;
      if (manualData) {
        lyricData = manualData;
      } else if (isLocal) {
        lyricData = await this.handleLocalLyric(
          path || downloadedEntry?.relativePath || "",
          id,
          settingStore.localLyricPriority === "embedded" ? "embedded" : "sidecar",
          isCurrent,
          downloadedEntry,
        );
      } else {
        lyricData = await this.handleOnlineLyric(id, platform);
      }
      // 校验请求有效性：如果期间发生切歌或发起了新的歌词请求，丢弃旧结果
      if (!isCurrent()) return;
      const exclude =
        isLocal && !manualData
          ? settingStore.enableLocalLyricsExclude
          : settingStore.enableOnlineLyricsExclude;
      if (exclude) lyricData = this.handleLyricExclude(lyricData);
      statusStore.manualLyricTarget = manualData ? (manualKeys?.key ?? null) : null;
      this.setFinalLyric(lyricData);
      statusStore.lyricIndex = this.calculateLyricIndex(statusStore.currentTime);
    } catch (error) {
      if (isCurrent()) {
        console.error("❌ 处理歌词失败:", error);
        // 重置歌词
        this.resetSongLyric();
      }
    }
  }
  /**
   * 计算歌词索引
   * - 普通歌词(LRC)：沿用当前按开始时间定位的算法
   * - 逐字歌词(YRC)：当播放时间位于某句 [time, endTime) 区间内时，索引为该句；
   *   若下一句开始时间落在上一句区间（对唱重叠），仍保持上一句索引，直到上一句结束。
   */
  public calculateLyricIndex(currentTime: number): number {
    const musicStore = useMusicStore();
    const statusStore = useStatusStore();
    const settingStore = useSettingStore();
    // 应用实时偏移（按歌曲 id 记忆） + 0.3s（解决对唱时歌词延迟问题）
    const offset = statusStore.getSongOffset(musicStore.playSong);
    const playSeek = currentTime + offset + 300;
    // 选择歌词类型
    const useYrc = !!(settingStore.showYrc && musicStore.songLyric.yrcData.length);
    const lyrics = useYrc ? musicStore.songLyric.yrcData : musicStore.songLyric.lrcData;
    // 无歌词时
    if (!lyrics || !lyrics.length) return -1;
    if (!useYrc) return findLyricBoundary(lyrics, playSeek, true) - 1;
    if (playSeek < (lyrics[0].startTime || 0)) return -1;
    const active = getActiveLyricIndices(lyrics, playSeek, 3);
    return active[0] ?? findLyricBoundary(lyrics, playSeek) - 1;
  }
}

export default new LyricManager();
