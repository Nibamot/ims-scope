/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { buildTsharkArgs, decodeBody, parseHeaderLines, TrafficDecoder, tsharkFields } from "./traffic-decoder";

import type { TrafficEntry } from "../../../common/terminal/pod-traffic";

// Real tshark 5.0 output for buildTsharkArgs(), from captures made for these tests:
// "curl" is HTTP/1 to a local server and HTTP/2 between Node.js clients and servers,
// "synthetic" and "dns" were built with text2pcap.
const tsharkOutput = {
  curl: [
    '{"timestamp":"1797673857895","layers":{"frame_number":["5"],"frame_time_epoch":["1797673857.895402000"],"ip_src":["127.0.0.1"],"ip_dst":["127.0.0.1"],"tcp_srcport":["49850"],"tcp_dstport":["18080"],"tcp_stream":["0"],"http_request_method":["GET"],"http_request_uri":["/?a=1"],"http_host":["127.0.0.1:18080"],"http_request_line":["Host: 127.0.0.1:18080\\r\\n","User-Agent: curl/8.14.1\\r\\n","Accept: */*\\r\\n","Authorization: Bearer x\\r\\n"]}}',
    '{"timestamp":"1797673857898","layers":{"frame_number":["9"],"frame_time_epoch":["1797673857.898384000"],"ip_src":["127.0.0.1"],"ip_dst":["127.0.0.1"],"tcp_srcport":["18080"],"tcp_dstport":["49850"],"tcp_stream":["0"],"http_request_uri":["/?a=1"],"http_response_code":["200"],"http_response_phrase":["OK"],"http_response_line":["Server: SimpleHTTP/0.6 Python/3.9.6\\r\\n","Date: Sat, 19 Dec 2026 09:50:57 GMT\\r\\n","Content-type: text/html; charset=utf-8\\r\\n","Content-Length: 508\\r\\n"],"http_request_in":["5"],"http_time":["0.002982000"],"http_file_data":["3c21444f43545950452048544d4c205055424c494320222d2f2f5733432f2f4454442048544d4c20342e30312f2f454e222022687474703a2f2f7777772e77332e6f72672f54522f68746d6c342f7374726963742e647464223e0a3c68746d6c3e0a3c686561643e0a3c6d65746120687474702d65717569763d22436f6e74656e742d547970652220636f6e74656e743d22746578742f68746d6c3b20636861727365743d7574662d38223e0a3c7469746c653e4469726563746f7279206c697374696e6720666f72202f3f613d313c2f7469746c653e0a3c2f686561643e0a3c626f64793e0a3c68313e4469726563746f7279206c697374696e6720666f72202f3f613d313c2f68313e0a3c68723e0a3c756c3e0a3c6c693e3c6120687265663d22682e70636170223e682e706361703c2f613e3c2f6c693e0a3c6c693e3c6120687265663d22687474702e70636170223e687474702e706361703c2f613e3c2f6c693e0a3c6c693e3c6120687265663d22687474702e747874223e687474702e7478743c2f613e3c2f6c693e0a3c6c693e3c6120687265663d226c6f2e706361706e67223e6c6f2e706361706e673c2f613e3c2f6c693e0a3c6c693e3c6120687265663d227372762e706964223e7372762e7069643c2f613e3c2f6c693e0a3c2f756c3e0a3c68723e0a3c2f626f64793e0a3c2f68746d6c3e0a"]}}',
    '{"timestamp":"1797673857912","layers":{"frame_number":["19"],"frame_time_epoch":["1797673857.912905000"],"ip_src":["127.0.0.1"],"ip_dst":["127.0.0.1"],"tcp_srcport":["49851"],"tcp_dstport":["18080"],"tcp_stream":["1"],"http_request_method":["GET"],"http_request_uri":["/missing"],"http_host":["127.0.0.1:18080"],"http_request_line":["Host: 127.0.0.1:18080\\r\\n","User-Agent: curl/8.14.1\\r\\n","Accept: */*\\r\\n"]}}',
    '{"timestamp":"1797673857917","layers":{"frame_number":["22"],"frame_time_epoch":["1797673857.917750000"],"ip_src":["127.0.0.1"],"ip_dst":["127.0.0.1"],"tcp_srcport":["18080"],"tcp_dstport":["49851"],"tcp_stream":["1"],"http_request_uri":["/missing"],"http_response_code":["404"],"http_response_phrase":["File not found"],"http_response_line":["Server: SimpleHTTP/0.6 Python/3.9.6\\r\\n","Date: Sat, 19 Dec 2026 09:50:57 GMT\\r\\n","Connection: close\\r\\n","Content-Type: text/html;charset=utf-8\\r\\n","Content-Length: 469\\r\\n"],"http_request_in":["19"],"http_time":["0.004845000"],"http_file_data":["3c21444f43545950452048544d4c205055424c494320222d2f2f5733432f2f4454442048544d4c20342e30312f2f454e220a202020202020202022687474703a2f2f7777772e77332e6f72672f54522f68746d6c342f7374726963742e647464223e0a3c68746d6c3e0a202020203c686561643e0a20202020202020203c6d65746120687474702d65717569763d22436f6e74656e742d547970652220636f6e74656e743d22746578742f68746d6c3b636861727365743d7574662d38223e0a20202020202020203c7469746c653e4572726f7220726573706f6e73653c2f7469746c653e0a202020203c2f686561643e0a202020203c626f64793e0a20202020202020203c68313e4572726f7220726573706f6e73653c2f68313e0a20202020202020203c703e4572726f7220636f64653a203430343c2f703e0a20202020202020203c703e4d6573736167653a2046696c65206e6f7420666f756e642e3c2f703e0a20202020202020203c703e4572726f7220636f6465206578706c616e6174696f6e3a20485454505374617475732e4e4f545f464f554e44202d204e6f7468696e67206d6174636865732074686520676976656e205552492e3c2f703e0a202020203c2f626f64793e0a3c2f68746d6c3e0a"]}}',
    '{"timestamp":"1797673858042","layers":{"frame_number":["32"],"frame_time_epoch":["1797673858.042493000"],"ip_src":["127.0.0.1"],"ip_dst":["127.0.0.1"],"tcp_srcport":["49852"],"tcp_dstport":["18443"],"tcp_stream":["2"],"http2_type":["4","1","0"],"http2_streamid":["0","1","1"],"http2_header_count":["4"],"http2_header_name":[":path",":method",":authority",":scheme"],"http2_header_value":["/svc.Orders/Get","POST","127.0.0.1:18443","http"]}}',
    '{"timestamp":"1797673858045","layers":{"frame_number":["35"],"frame_time_epoch":["1797673858.045821000"],"ip_src":["127.0.0.1"],"ip_dst":["127.0.0.1"],"tcp_srcport":["18443"],"tcp_dstport":["49852"],"tcp_stream":["2"],"http2_type":["4","1","0"],"http2_streamid":["0","1","1"],"http2_header_count":["3"],"http2_header_name":[":status","content-type","date"],"http2_header_value":["200","application/grpc","Sat, 19 Dec 2026 09:50:58 GMT"]}}',
    '{"timestamp":"1797673858046","layers":{"frame_number":["37"],"frame_time_epoch":["1797673858.046081000"],"ip_src":["127.0.0.1"],"ip_dst":["127.0.0.1"],"tcp_srcport":["49852"],"tcp_dstport":["18443"],"tcp_stream":["2"],"http2_type":["4","1","0"],"http2_streamid":["0","3","3"],"http2_header_count":["4"],"http2_header_name":[":path",":method",":authority",":scheme"],"http2_header_value":["/fail","POST","127.0.0.1:18443","http"]}}',
    '{"timestamp":"1797673858046","layers":{"frame_number":["39"],"frame_time_epoch":["1797673858.046181000"],"ip_src":["127.0.0.1"],"ip_dst":["127.0.0.1"],"tcp_srcport":["18443"],"tcp_dstport":["49852"],"tcp_stream":["2"],"http2_type":["1","0"],"http2_streamid":["3","3"],"http2_header_count":["3"],"http2_header_name":[":status","content-type","date"],"http2_header_value":["503","application/grpc","Sat, 19 Dec 2026 09:50:58 GMT"]}}',
  ],
  synthetic: [
    '{"timestamp":"1797674198000","layers":{"frame_number":["1"],"frame_time_epoch":["1797674198.000001000"],"ip_src":["10.0.0.1"],"ip_dst":["10.0.0.2"],"tcp_srcport":["40000"],"tcp_dstport":["8080"],"tcp_stream":["0"],"http_request_method":["GET"],"http_request_uri":["/api/orders?id=7"],"http_host":["orders.default.svc"],"http_request_line":["Host: orders.default.svc\\r\\n","Authorization: Bearer secret\\r\\n","User-Agent: curl/8\\r\\n"]}}',
    '{"timestamp":"1797674198000","layers":{"frame_number":["2"],"frame_time_epoch":["1797674198.000002000"],"ip_src":["10.0.0.2"],"ip_dst":["10.0.0.1"],"tcp_srcport":["8080"],"tcp_dstport":["40000"],"tcp_stream":["0"],"http_request_uri":["/api/orders?id=7"],"http_response_code":["404"],"http_response_phrase":["Not Found"],"http_response_line":["Content-Type: application/json\\r\\n","Content-Length: 22\\r\\n"],"http_request_in":["1"],"http_time":["0.000001000"],"http_file_data":["7b226964223a372c226974656d73223a5b312c325d7d"]}}',
  ],
  dns: [
    '{"timestamp":"1797674198000","layers":{"frame_number":["1"],"frame_time_epoch":["1797674198.000001000"],"ip_src":["10.0.0.5"],"ip_dst":["10.96.0.10"],"udp_srcport":["53000"],"udp_dstport":["53"],"dns_flags_response":["False"],"dns_qry_name":["orders.default.svc.cluster.local"],"dns_qry_type":["1"]}}',
    '{"timestamp":"1797674198000","layers":{"frame_number":["2"],"frame_time_epoch":["1797674198.000002000"],"ip_src":["10.96.0.10"],"ip_dst":["10.0.0.5"],"udp_srcport":["53"],"udp_dstport":["53000"],"dns_flags_response":["True"],"dns_qry_name":["orders.default.svc.cluster.local"],"dns_qry_type":["1"],"dns_flags_rcode":["0"],"dns_response_to":["1"],"dns_time":["0.000001000"],"dns_a":["10.96.4.7"]}}',
    '{"timestamp":"1797674198000","layers":{"frame_number":["3"],"frame_time_epoch":["1797674198.000003000"],"ip_src":["10.0.0.5"],"ip_dst":["10.96.0.10"],"udp_srcport":["53000"],"udp_dstport":["53"],"dns_flags_response":["False"],"dns_qry_name":["nope.example"],"dns_qry_type":["28"]}}',
    '{"timestamp":"1797674198000","layers":{"frame_number":["4"],"frame_time_epoch":["1797674198.000004000"],"ip_src":["10.96.0.10"],"ip_dst":["10.0.0.5"],"udp_srcport":["53"],"udp_dstport":["53000"],"dns_flags_response":["True"],"dns_qry_name":["nope.example"],"dns_qry_type":["28"],"dns_flags_rcode":["3"],"dns_response_to":["3"],"dns_time":["0.000001000"]}}',
  ],
  tls: [
    '{"timestamp":"1797674069791","layers":{"frame_number":["5"],"frame_time_epoch":["1797674069.791783000"],"ip_src":["127.0.0.1"],"ip_dst":["127.0.0.1"],"tcp_srcport":["49867"],"tcp_dstport":["18444"],"tcp_stream":["0"],"tls_handshake_type":["1"],"tls_handshake_extensions_server_name":["orders.example"]}}',
  ],
};

const decode = (lines: string[], decoder = new TrafficDecoder()) => {
  for (const line of lines) {
    decoder.handleLine(line);
  }

  return decoder.snapshot().entries;
};

const packet = (layers: Record<string, string[]>) => JSON.stringify({ timestamp: "0", layers });

describe("tshark arguments", () => {
  it("reads pcap from stdin and prints a JSON line per packet at once, without name lookups", () => {
    const args = buildTsharkArgs();

    expect(args.slice(0, 5)).toEqual(["-i", "-", "-l", "-Q", "-n"]);
    expect(args).toContain("ek");
  });

  it("asks for every field the decoder reads", () => {
    const args = buildTsharkArgs();

    expect(tsharkFields.every((field) => args[args.indexOf(field) - 1] === "-e")).toBe(true);
  });
});

describe("HTTP/1", () => {
  const [ok, missing] = decode(tsharkOutput.curl).filter((entry) => entry.protocol === "HTTP/1");

  it("pairs each request with its response", () => {
    expect(ok).toMatchObject({
      method: "GET",
      path: "/?a=1",
      host: "127.0.0.1:18080",
      status: 200,
      statusText: "OK",
      client: { ip: "127.0.0.1", port: 49850 },
      server: { ip: "127.0.0.1", port: 18080 },
    });
    expect(missing).toMatchObject({ path: "/missing", status: 404, statusText: "File not found" });
  });

  it("times the response from its request", () => {
    expect(ok.durationMs).toBeCloseTo(2.982, 3);
  });

  it("keeps the headers of both sides", () => {
    expect(ok.requestHeaders).toContainEqual(["User-Agent", "curl/8.14.1"]);
    expect(ok.responseHeaders).toContainEqual(["Server", "SimpleHTTP/0.6 Python/3.9.6"]);
  });

  it("decodes a text body", () => {
    expect(missing.responseBody).toMatchObject({ binary: false, truncated: false, size: 469 });
    expect(missing.responseBody?.text).toMatch(/^<!DOCTYPE HTML/);
  });

  it("keeps credentials as they were sent: the tab hides them", () => {
    const [entry] = decode(tsharkOutput.synthetic);

    expect(entry.requestHeaders).toContainEqual(["Authorization", "Bearer secret"]);
    expect(entry.responseBody?.text).toBe('{"id":7,"items":[1,2]}');
    expect(entry).toMatchObject({ client: { ip: "10.0.0.1", port: 40000 }, server: { ip: "10.0.0.2", port: 8080 } });
  });

  it("shows a response whose request was not captured on its own", () => {
    const [entry] = decode([tsharkOutput.synthetic[1]]);

    expect(entry).toMatchObject({ status: 404, path: "/api/orders?id=7", client: { ip: "10.0.0.1" } });
    expect(entry.method).toBeUndefined();
  });

  it("leaves out headers and bodies of pipelined requests, which tshark runs together", () => {
    const entries = decode([
      packet({
        frame_number: ["1"],
        http_request_method: ["GET", "POST"],
        http_request_uri: ["/a", "/b"],
        http_request_line: ["Host: x\r\n", "Host: x\r\n"],
      }),
    ]);

    expect(entries.map((entry) => [entry.method, entry.path, entry.requestHeaders])).toEqual([
      ["GET", "/a", undefined],
      ["POST", "/b", undefined],
    ]);
  });
});

describe("HTTP/2", () => {
  const [get, fail] = decode(tsharkOutput.curl).filter((entry) => entry.protocol === "HTTP/2");

  it("pairs requests and responses by stream", () => {
    expect(get).toMatchObject({ method: "POST", path: "/svc.Orders/Get", host: "127.0.0.1:18443", status: 200 });
    expect(fail).toMatchObject({ method: "POST", path: "/fail", status: 503 });
    expect(get.responseHeaders).toContainEqual(["content-type", "application/grpc"]);
    expect(get.durationMs).toBeCloseTo(3.328, 3);
  });

  it("splits several HEADERS frames of one packet by their counts", () => {
    const [a, b] = decode([
      packet({
        frame_number: ["1"],
        tcp_stream: ["4"],
        http2_type: ["1", "1"],
        http2_streamid: ["1", "3"],
        http2_header_count: ["2", "2"],
        http2_header_name: [":method", ":path", ":method", ":path"],
        http2_header_value: ["GET", "/one", "PUT", "/two"],
      }),
    ]);

    expect([a.method, a.path, b.method, b.path]).toEqual(["GET", "/one", "PUT", "/two"]);
  });

  it("adds trailers, such as a gRPC status, to the response", () => {
    const [entry] = decode([
      packet({
        frame_number: ["1"],
        tcp_stream: ["0"],
        http2_type: ["1"],
        http2_streamid: ["1"],
        http2_header_count: ["1"],
        http2_header_name: [":method"],
        http2_header_value: ["POST"],
      }),
      packet({
        frame_number: ["2"],
        tcp_stream: ["0"],
        http2_type: ["1", "0", "1"],
        http2_streamid: ["1", "1", "1"],
        http2_header_count: ["1", "1"],
        http2_header_name: [":status", "grpc-status"],
        http2_header_value: ["200", "14"],
      }),
    ]);

    expect(entry.status).toBe(200);
    expect(entry.responseHeaders).toEqual([
      [":status", "200"],
      ["grpc-status", "14"],
    ]);
  });

  it("skips a packet whose header lists cannot be split", () => {
    expect(
      decode([
        packet({
          frame_number: ["1"],
          http2_type: ["1", "5"],
          http2_streamid: ["1", "1"],
          http2_header_count: ["1"],
          http2_header_name: [":method", ":path"],
          http2_header_value: ["GET", "/"],
        }),
      ]),
    ).toEqual([]);
  });
});

describe("DNS", () => {
  const [found, notFound] = decode(tsharkOutput.dns);

  it("pairs queries with their answers", () => {
    expect(found).toMatchObject({
      protocol: "DNS",
      query: "orders.default.svc.cluster.local",
      queryType: "A",
      answers: ["10.96.4.7"],
      rcode: "NOERROR",
      client: { ip: "10.0.0.5", port: 53000 },
      server: { ip: "10.96.0.10", port: 53 },
    });
    expect(notFound).toMatchObject({ query: "nope.example", queryType: "AAAA", rcode: "NXDOMAIN", answers: [] });
  });
});

describe("TLS", () => {
  it("shows the server name a client asked for", () => {
    expect(decode(tsharkOutput.tls)).toEqual([
      expect.objectContaining({
        protocol: "TLS",
        serverName: "orders.example",
        server: { ip: "127.0.0.1", port: 18444 },
      }),
    ]);
  });
});

describe("keeping entries", () => {
  it("drops the oldest beyond the limit, and no longer pairs with them", () => {
    const decoder = new TrafficDecoder({ maxEntries: 2 });
    const entries = decode(
      [...tsharkOutput.dns.slice(0, 1), ...tsharkOutput.dns.slice(2), tsharkOutput.dns[1]],
      decoder,
    );

    expect(decoder.dropped).toBe(1);
    expect(entries.map((entry) => [entry.query, entry.rcode])).toEqual([
      ["nope.example", "NXDOMAIN"],
      ["orders.default.svc.cluster.local", "NOERROR"],
    ]);
  });

  it("does not pair across a tshark session reset, whose frame numbers start over", () => {
    // frame 3 asks, frame 1 starts over, then frame 4 answers the forgotten frame 3
    const entries = decode([tsharkOutput.dns[2], tsharkOutput.dns[0], tsharkOutput.dns[3]]);

    expect(entries.map((entry) => [entry.query, entry.rcode])).toEqual([
      ["nope.example", undefined],
      ["orders.default.svc.cluster.local", undefined],
      ["nope.example", "NXDOMAIN"],
    ]);
  });

  it("reports only what changed since the last time", () => {
    const decoder = new TrafficDecoder();

    decoder.handleLine(tsharkOutput.dns[0]);
    expect(decoder.takeChanges().entries).toHaveLength(1);
    expect(decoder.takeChanges().entries).toHaveLength(0);

    decoder.handleLine(tsharkOutput.dns[1]);

    const [updated] = decoder.takeChanges().entries as TrafficEntry[];

    expect(updated).toMatchObject({ id: 1, rcode: "NOERROR" });
  });

  it("forgets everything on clear", () => {
    const decoder = new TrafficDecoder();

    decode(tsharkOutput.dns, decoder);
    decoder.clear();

    expect(decoder.snapshot()).toEqual({ reset: true, entries: [], dropped: 0 });
  });

  it("ignores lines that are not packets", () => {
    expect(decode(['{"index":{"_index":"packets-2026-12-19"}}', "not json", '{"timestamp":'])).toEqual([]);
  });
});

describe("bodies", () => {
  it("cuts long ones, without counting a character cut in half as binary", () => {
    // 5 bytes: "a", "é", "a" and the first of the next "é"'s two
    const body = decodeBody(Buffer.from("aé".repeat(10)).toString("hex"), 5);

    expect(body).toEqual({ text: "aéa", size: 30, truncated: true, binary: false });
  });

  it("gives only the size of binary ones", () => {
    expect(decodeBody("00ff10")).toEqual({ size: 3, truncated: false, binary: true });
    expect(decodeBody("c328")).toEqual({ size: 2, truncated: false, binary: true });
  });

  it("reads tshark's colon-separated hex too", () => {
    expect(decodeBody("68:69")?.text).toBe("hi");
  });
});

describe("header lines", () => {
  it("splits at the first colon", () => {
    expect(parseHeaderLines(["Host: a:80\r\n", "X-Empty:\r\n", "garbage\r\n"])).toEqual([
      ["Host", "a:80"],
      ["X-Empty", ""],
    ]);
  });
});
