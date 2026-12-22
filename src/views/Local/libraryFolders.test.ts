import { expect, it } from "vitest";
import { shallowRef } from "vue";
import { createLibrarySongRows } from "@/platform/library/librarySongRows";
import type { ScanEntry } from "@/platform/mygo.bindings";
import { groupLibraryFolders } from "./libraryFolders";

function scanEntry(grantToken: string, fileId: string, relativePath: string): ScanEntry {
  return {
    ref: { grantToken, fileId, version: "v1", relativePath },
    relativePath,
    filename: "same.flac",
    size: 10,
    metadata: {
      Title: "Song",
      Artists: [],
      Album: "",
      Container: "flac",
      AlbumArtists: [],
      Comment: "",
      Lyrics: "",
      Pictures: [],
      PicturesLoaded: false,
      DurationSeconds: 5,
      BitrateKbps: 1600,
      SampleRateHz: 96000,
      Channels: 2,
      BitsPerSample: 24,
      Codec: "flac",
    },
  };
}

it("groups original and CUE rows by their direct folder and distinct authorized roots", () => {
  const first = scanEntry("first", "first-file", "Nested/Live/same.flac");
  const second = scanEntry("second", "second-file", first.relativePath);
  const direct = scanEntry("first", "root-file", "same.flac");
  const revoked = scanEntry("revoked", "revoked-file", first.relativePath);
  first.cue = {
    title: "Live album",
    performer: "Artist",
    tracks: [
      { number: 1, title: "First", startFrame: 0 },
      { number: 2, title: "Second", startFrame: 150 },
    ],
  };
  const { value: songs } = createLibrarySongRows(shallowRef([first, second, direct, revoked]));
  const entries = new Map(
    songs.map((song, index) => [song.id, [first, first, second, direct, revoked][index]]),
  );
  const directories = new Map([
    ["first", "/archive/Music"],
    ["second", "C:\\vault\\Music"],
  ]);
  const folders = groupLibraryFolders(songs, {
    findEntry: (id) => entries.get(id),
    directoryPath: (token) => directories.get(token),
  });
  expect(folders.map((folder) => folder.path)).toEqual([
    "/archive/Music",
    "/archive/Music/Nested/Live",
    "C:\\vault\\Music\\Nested\\Live",
  ]);
  expect(new Set(folders.map((folder) => folder.key)).size).toBe(3);
  expect(folders[0].songs[0]).toBe(songs[3]);
  expect(folders[1].songs[0]).toBe(songs[0]);
  expect(folders[1].songs[1]).toBe(songs[1]);
  expect(folders[2].songs[0]).toBe(songs[2]);
  expect(folders[1].songs.map(({ id }) => id)).toEqual([
    "mygo-local:first-file:cue:1",
    "mygo-local:first-file:cue:2",
  ]);
  expect(songs.slice(0, 2).map(({ localEncoding }) => localEncoding)).toEqual([
    "FLAC 24-bit / 96 kHz",
    "FLAC 24-bit / 96 kHz",
  ]);
});
