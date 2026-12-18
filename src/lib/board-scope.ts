import { AsyncLocalStorage } from "node:async_hooks";

// An API key scoped to ordinary boards never grants access to the operator,
// even when its owner has an administrator session elsewhere.
export const personalKeyRequest = new AsyncLocalStorage<boolean>();
