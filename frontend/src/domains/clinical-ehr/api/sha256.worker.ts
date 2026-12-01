import { hashBlobIncrementally } from "./incrementalFileHash";

self.onmessage = (event: MessageEvent<Blob>) => {
  void hashBlobIncrementally(event.data).then(
    (hash) => self.postMessage({ hash }),
    (error: unknown) => self.postMessage({
      error: error instanceof Error ? error.message : String(error),
    }),
  );
};
