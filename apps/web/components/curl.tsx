import { API_BASE_URL } from "@/lib/api";

/** A curl command for an API path. On a narrow screen it breaks before the path, never inside a word. */
export function Curl({ path }: { path: string }) {
  return (
    <code>
      curl {API_BASE_URL}
      <wbr />
      {path}
    </code>
  );
}
