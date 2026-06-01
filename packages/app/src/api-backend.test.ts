import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiBackend } from "./api-backend";

const localFilesInfo = {
  kind: "local-files" as const,
  label: "Local files",
  detail: "Markdown file on disk",
  projectPath: "/work",
};

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

describe("ApiBackend token plumbing", () => {
  const originalFetch = global.fetch;
  const originalEventSource = global.EventSource;
  let fetchMock: ReturnType<typeof vi.fn>;
  const eventSourceUrls: string[] = [];

  beforeEach(() => {
    fetchMock = vi.fn(async () => jsonResponse({ id: "draft", content: "x" }));
    global.fetch = fetchMock as unknown as typeof fetch;
    eventSourceUrls.length = 0;
    class FakeEventSource {
      constructor(url: string) {
        eventSourceUrls.push(url);
      }
      addEventListener() {}
      close() {}
      onerror: ((error: unknown) => void) | null = null;
    }
    global.EventSource = FakeEventSource as unknown as typeof EventSource;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    global.EventSource = originalEventSource;
    vi.restoreAllMocks();
  });

  function authHeaderOfLastCall(): string | undefined {
    const init = fetchMock.mock.calls.at(-1)?.[1] as RequestInit | undefined;
    return (init?.headers as Record<string, string> | undefined)?.Authorization;
  }

  it("sends a bearer header on data fetches when a token is set", async () => {
    const backend = new ApiBackend(localFilesInfo, "secret-token");

    await backend.getMarkdownFile("draft.md");
    expect(authHeaderOfLastCall()).toBe("Bearer secret-token");

    await backend.saveMarkdownFile("draft.md", "# Edited\n");
    expect(authHeaderOfLastCall()).toBe("Bearer secret-token");

    await backend.getReviewWatchStatus("draft.md");
    expect(authHeaderOfLastCall()).toBe("Bearer secret-token");
  });

  it("omits the auth header when no token is set", async () => {
    const backend = new ApiBackend(localFilesInfo);

    await backend.getMarkdownFile("draft.md");
    expect(authHeaderOfLastCall()).toBeUndefined();
  });

  it("rides the token in the EventSource URL (headers are impossible there)", () => {
    const backend = new ApiBackend(localFilesInfo, "secret-token");

    backend.watchMarkdownFile("draft.md", () => {});

    expect(eventSourceUrls).toHaveLength(1);
    const url = new URL(eventSourceUrls[0] as string, "http://localhost");
    expect(url.searchParams.get("token")).toBe("secret-token");
    expect(url.searchParams.get("path")).toBe("draft.md");
  });

  it("rides the token in image URLs so <img> tags load", () => {
    const withToken = new ApiBackend(localFilesInfo, "secret-token");
    const url = new URL(
      withToken.resolveFileUrl("./assets/pic.png") ?? "",
      "http://localhost",
    );
    expect(url.searchParams.get("token")).toBe("secret-token");
    expect(url.searchParams.get("path")).toBe("assets/pic.png");

    const withoutToken = new ApiBackend(localFilesInfo);
    const plain = new URL(
      withoutToken.resolveFileUrl("./assets/pic.png") ?? "",
      "http://localhost",
    );
    expect(plain.searchParams.get("token")).toBeNull();
  });
});
