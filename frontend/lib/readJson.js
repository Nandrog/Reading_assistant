export async function readJson(response) {
  try {
    return await response.json();
  } catch {
    return {
      detail: response.status >= 500
        ? "The service is temporarily unavailable. Please try again."
        : "Could not complete this request. Please try again.",
    };
  }
}
