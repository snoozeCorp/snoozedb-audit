import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export interface FakeRequest {
  action: string;
  region: string;
  accessKeyId: string;
  params: URLSearchParams;
}

/** Returns the XML inside the result element, or an error to send. */
export type FakeHandler = (
  request: FakeRequest,
) => string | { status: number; code: string; reason?: string };

export interface FakeAws {
  url: string;
  requests: FakeRequest[];
  close: () => Promise<void>;
}

function isEc2(action: string): boolean {
  return ["DescribeRegions", "DescribeAddresses", "DescribeVolumes"].includes(action);
}

function body(action: string, xml: string): string {
  if (isEc2(action)) return `<${action}Response>${xml}</${action}Response>`;
  return `<${action}Response><${action}Result>${xml}</${action}Result></${action}Response>`;
}

function errorBody(action: string, code: string, reason = ""): string {
  const error = `<Error><Code>${code}</Code><Message>arn:aws:iam::123456789012:user/x ${reason}</Message></Error>`;
  return isEc2(action)
    ? `<Response><Errors>${error}</Errors></Response>`
    : `<ErrorResponse>${error}</ErrorResponse>`;
}

/** A local server speaking the AWS Query protocol, used through AWS_ENDPOINT_URL. */
export async function startFakeAws(handler: FakeHandler): Promise<FakeAws> {
  const requests: FakeRequest[] = [];
  const server: Server = createServer((request, response) => {
    let text = "";
    request.on("data", (chunk) => (text += String(chunk)));
    request.on("end", () => {
      const params = new URLSearchParams(text);
      const scope = /Credential=([^/]+)\/\d+\/([^/]+)\//.exec(request.headers.authorization ?? "");
      const action = params.get("Action") ?? "";
      const parsed = { action, params, accessKeyId: scope?.[1] ?? "", region: scope?.[2] ?? "" };
      requests.push(parsed);
      const result = handler(parsed);
      const failed = typeof result !== "string";
      response.writeHead(failed ? result.status : 200, { "content-type": "text/xml" });
      response.end(failed ? errorBody(action, result.code, result.reason) : body(action, result));
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
