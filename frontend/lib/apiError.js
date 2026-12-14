export async function jsonBody(request) {
  try {
    return await request.json();
  } catch {
    throw new Error("The request body could not be read. Please try again.");
  }
}

export function prismaError(error) {
  console.error(error);
  return "The account or database service is temporarily unavailable. Please try again.";
}
