import type { AsyncLocalStorage } from "node:async_hooks";
import mongoose, {
  type Connection,
  type InferSchemaType,
  type Model,
  type Schema,
} from "mongoose";
import { runtimeEnv } from "@/lib/runtime-env";

/**
 * Database access that is safe on Cloudflare Workers.
 *
 * Workers forbid sharing network I/O (sockets, pending promises) between
 * requests. A cached global Mongoose connection therefore makes later requests
 * wait on I/O owned by an earlier request, which Cloudflare reports as
 * "Worker's code had hung" (Error 1101).
 *
 * Instead, every request gets its own private connection:
 *  - `worker-entry.mjs` wraps each request in an AsyncLocalStorage "scope" that
 *    is shared through `globalThis[SCOPE_KEY]`, and closes every connection
 *    registered in that scope once the response has finished streaming.
 *  - `connectDB()` opens (once per request) a connection and stores it in the
 *    scope.
 *  - Models created with `defineModel()` resolve to the current request's
 *    connection, so existing code like `Member.find()` keeps working unchanged.
 *
 * Outside a Worker request (`next dev`, CLI scripts) there is no scope, so a
 * single process-wide connection is used, exactly like a normal Node.js app.
 */

type RequestScope = {
  connections: Set<Connection>;
  conn?: Connection;
  connPromise?: Promise<Connection>;
};

/** Must match the key used in worker-entry.mjs. */
const SCOPE_KEY = Symbol.for("matrimony.db.request-scope");

type FallbackState = { conn?: Connection; promise?: Promise<Connection> };
const FALLBACK_KEY = Symbol.for("matrimony.db.fallback");

function getRequestScope(): RequestScope | undefined {
  const als = (globalThis as unknown as Record<symbol, unknown>)[SCOPE_KEY] as
    | AsyncLocalStorage<RequestScope>
    | undefined;
  return als?.getStore();
}

function getFallback(): FallbackState {
  const g = globalThis as unknown as Record<symbol, FallbackState | undefined>;
  return (g[FALLBACK_KEY] ??= {});
}

function connectOptions(dbName: string, inWorkerRequest: boolean) {
  return {
    dbName,
    bufferCommands: false,
    // Index/collection creation is a one-time job. Doing it for every
    // short-lived per-request connection would add needless round trips.
    autoIndex: !inWorkerRequest,
    autoCreate: !inWorkerRequest,
    maxPoolSize: 5,
    minPoolSize: 0,
    serverSelectionTimeoutMS: 10_000,
    connectTimeoutMS: 10_000,
    socketTimeoutMS: 30_000,
  };
}

async function openScopedConnection(
  scope: RequestScope,
  uri: string,
  dbName: string,
): Promise<Connection> {
  const conn = mongoose.createConnection(uri, connectOptions(dbName, true));
  // Register immediately so it is closed at the end of the request even if
  // the connection attempt is still in flight.
  scope.connections.add(conn);
  try {
    await conn.asPromise();
  } catch (err) {
    scope.connections.delete(conn);
    await conn.close(true).catch(() => {});
    throw err;
  }
  return conn;
}

export async function connectDB(): Promise<Connection> {
  const MONGODB_URI = runtimeEnv("MONGODB_URI");
  const MONGODB_DB_NAME = getDbName();

  if (!MONGODB_URI) {
    throw new Error("Please define MONGODB_URI in your environment");
  }

  const scope = getRequestScope();

  if (scope) {
    // Dead connection inside this request: drop it and reconnect.
    if (scope.conn && scope.conn.readyState !== 1) {
      const dead = scope.conn;
      scope.conn = undefined;
      scope.connPromise = undefined;
      scope.connections.delete(dead);
      dead.close(true).catch(() => {});
    }

    if (scope.conn) return scope.conn;

    if (!scope.connPromise) {
      scope.connPromise = openScopedConnection(
        scope,
        MONGODB_URI,
        MONGODB_DB_NAME,
      )
        .then((conn) => {
          scope.conn = conn;
          return conn;
        })
        .catch((err) => {
          scope.connPromise = undefined;
          throw err;
        });
    }
    return scope.connPromise;
  }

  // No Worker request scope (next dev / CLI scripts): one shared connection.
  const fallback = getFallback();

  if (fallback.conn && fallback.conn.readyState !== 1) {
    const dead = fallback.conn;
    fallback.conn = undefined;
    fallback.promise = undefined;
    dead.close(true).catch(() => {});
  }

  if (fallback.conn) return fallback.conn;

  if (!fallback.promise) {
    fallback.promise = mongoose
      .createConnection(MONGODB_URI, connectOptions(MONGODB_DB_NAME, false))
      .asPromise()
      .then((conn) => {
        fallback.conn = conn;
        return conn;
      })
      .catch((err) => {
        fallback.promise = undefined;
        throw err;
      });
  }
  return fallback.promise;
}

export function getDbName() {
  return runtimeEnv("MONGODB_DB_NAME") || "business_site";
}

/** The connection that models should currently use, if connectDB() ran. */
function getActiveConnection(): Connection | undefined {
  const scope = getRequestScope();
  if (scope) return scope.conn;
  return getFallback().conn;
}

/**
 * Defines a model that always runs on the current request's connection.
 * Behaves like a normal Mongoose model (`find`, `create`, `new Model(...)`,
 * ...), but you must `await connectDB()` earlier in the same request.
 */
export function defineModel<TSchema extends Schema>(
  name: string,
  schema: TSchema,
): Model<InferSchemaType<TSchema>> {
  const perConnection = new WeakMap<Connection, Model<InferSchemaType<TSchema>>>();

  function resolve(): Model<InferSchemaType<TSchema>> {
    const conn = getActiveConnection();
    if (!conn) {
      throw new Error(
        `Model "${name}" used before connectDB() was awaited in this request.`,
      );
    }
    let model = perConnection.get(conn);
    if (!model) {
      // Only happens in `next dev` after a hot reload (the long-lived dev
      // connection still holds the previous compile). Per-request Worker
      // connections are always fresh.
      if (conn.models[name]) conn.deleteModel(name);
      model = conn.model(name, schema) as unknown as Model<
        InferSchemaType<TSchema>
      >;
      perConnection.set(conn, model);
    }
    return model;
  }

  // A plain function is used as the Proxy target so `new Model(...)` works.
  const target = function () {} as unknown as Model<InferSchemaType<TSchema>>;

  return new Proxy(target, {
    get(_t, prop) {
      // Be inert for inspection (await, console.log, ...) outside a request.
      if ((typeof prop === "symbol" || prop === "then") && !getActiveConnection()) {
        return undefined;
      }
      const model = resolve();
      const value = Reflect.get(model, prop, model);
      return typeof value === "function" ? value.bind(model) : value;
    },
    has(_t, prop) {
      return Reflect.has(resolve(), prop);
    },
    construct(_t, args) {
      const Ctor = resolve() as unknown as new (...a: unknown[]) => object;
      return new Ctor(...args);
    },
  });
}
