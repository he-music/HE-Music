import { measureAutoMixMusic } from "./autoMixMusic";

self.onmessage = (event: MessageEvent<Parameters<typeof measureAutoMixMusic>>) => {
  self.postMessage(measureAutoMixMusic(...event.data));
};
