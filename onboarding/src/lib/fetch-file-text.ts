// The plain sentence a brand owner sees when a file cannot be built (never a raw error body).
export const FILE_BUILD_FAILED = "This file could not be built. Try again.";

// Fetch a file as text. Returns the text, or the plain sentence on any failure.
export async function fetchFileText(url: string): Promise<string> {
  try {
    const res = await fetch(url);
    if (!res.ok) return FILE_BUILD_FAILED;
    return await res.text();
  } catch {
    return FILE_BUILD_FAILED;
  }
}
