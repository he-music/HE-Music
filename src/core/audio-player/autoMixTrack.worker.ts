import { decodeMixTrack } from "./autoMixTrackDecode";

self.onmessage = async (event: MessageEvent<string>) => {
  const result = await decodeMixTrack(event.data).catch(() => undefined);
  self.postMessage(result);
};
