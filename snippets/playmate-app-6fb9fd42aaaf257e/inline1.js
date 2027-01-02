
// A redirect could carry the key elsewhere, so none is followed.
export async function ask_ai(url, headers, body) {
  const response = await fetch(url, {
    method: body === undefined ? "GET" : "POST",
    headers: JSON.parse(headers),
    body,
    credentials: "omit",
    redirect: "error",
    referrerPolicy: "no-referrer",
  });
  return [response.status, await response.text()];
}
