import { renderDocument } from './renderDocument';
import type { DocumentWorkerRequest, DocumentWorkerResponse } from './documentWorkerProtocol';

self.addEventListener('message', async (event: MessageEvent<DocumentWorkerRequest>) => {
  let response: DocumentWorkerResponse;
  try {
    response = { result: await renderDocument(event.data) };
  } catch (error) {
    response = {
      error:
        error instanceof Error
          ? { name: error.name, message: error.message }
          : {
              name: 'Error',
              message: String(error),
            },
    };
  }
  self.postMessage(response);
});
