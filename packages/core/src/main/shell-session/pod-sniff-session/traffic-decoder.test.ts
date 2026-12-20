/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import {
  buildTsharkArgs,
  decodeBody,
  parseHeaderLines,
  pingTimeoutMs,
  TrafficDecoder,
  tsharkFields,
  undecodedConnectionMs,
} from "./traffic-decoder";

import type { TrafficEntry } from "../../../common/terminal/pod-traffic";

// Real tshark 5.0 output for buildTsharkArgs(), from captures made for these tests:
// "curl" is HTTP/1 to a local server and HTTP/2 between Node.js clients and servers,
// "synthetic" and "dns" were built with text2pcap. "http2Bodies" is HTTP/2 between Node.js
// clients and servers, with bodies. "connections" was built with a script.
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
  // HTTP/2 with bodies between Node.js clients and servers: JSON, gzip, gRPC, a
  // body sent in pieces, and gRPC messages ended by trailers.
  http2Bodies: [
    '{"timestamp":"1797717229028","layers":{"frame_number":["7"],"frame_time_epoch":["1797717229.028798000"],"ip_src":["127.0.0.1"],"ip_dst":["127.0.0.1"],"tcp_srcport":["55539"],"tcp_dstport":["18080"],"tcp_stream":["0"],"http2_type":["4","1","0"],"http2_streamid":["0","1","1"],"http2_length":["0","38","43"],"http2_flags_end_stream":["False","True"],"http2_data_data":["7b226974656d223a22626f6f6b222c22717479223a322c2270617373776f7264223a22733363726574227d"],"http2_header_count":["5"],"http2_header_name":[":path",":method",":authority",":scheme","content-type"],"http2_header_value":["/api/orders","POST","127.0.0.1:18080","http","application/json"]}}',
    '{"timestamp":"1797717229033","layers":{"frame_number":["11"],"frame_time_epoch":["1797717229.033516000"],"ip_src":["127.0.0.1"],"ip_dst":["127.0.0.1"],"tcp_srcport":["18080"],"tcp_dstport":["55539"],"tcp_stream":["0"],"http2_type":["4","1","0"],"http2_streamid":["0","1","1"],"http2_length":["0","41","84"],"http2_flags_end_stream":["False","True"],"http2_data_data":["7b22676f74223a227b5c226974656d5c223a5c22626f6f6b5c222c5c227174795c223a322c5c2270617373776f72645c223a5c227333637265745c227d222c2270617468223a222f6170692f6f7264657273227d"],"http2_header_count":["3"],"http2_header_name":[":status","content-type","date"],"http2_header_value":["201","application/json","Sat, 19 Dec 2026 21:53:49 GMT"]}}',
    '{"timestamp":"1797717229034","layers":{"frame_number":["13"],"frame_time_epoch":["1797717229.034285000"],"ip_src":["127.0.0.1"],"ip_dst":["127.0.0.1"],"tcp_srcport":["55539"],"tcp_dstport":["18080"],"tcp_stream":["0"],"http2_type":["1"],"http2_streamid":["3"],"http2_length":["9"],"http2_flags_end_stream":["True"],"http2_header_count":["4"],"http2_header_name":[":path",":method",":authority",":scheme"],"http2_header_value":["/gzip","GET","127.0.0.1:18080","http"]}}',
    '{"timestamp":"1797717229034","layers":{"frame_number":["15"],"frame_time_epoch":["1797717229.034763000"],"ip_src":["127.0.0.1"],"ip_dst":["127.0.0.1"],"tcp_srcport":["18080"],"tcp_dstport":["55539"],"tcp_stream":["0"],"http2_type":["1","0"],"http2_streamid":["3","3"],"http2_length":["8","45"],"http2_flags_end_stream":["False","True"],"http2_data_data":["1f8b0800000000000013ab56ca48cdc9c957b2524aafca2c28484d51d251ca53b232ac050094cfe05919000000"],"http2_header_count":["4"],"http2_header_name":[":status","content-type","content-encoding","date"],"http2_header_value":["200","application/json","gzip","Sat, 19 Dec 2026 21:53:49 GMT"]}}',
    '{"timestamp":"1797717229035","layers":{"frame_number":["41"],"frame_time_epoch":["1797717229.035624000"],"ip_src":["127.0.0.1"],"ip_dst":["127.0.0.1"],"tcp_srcport":["55539"],"tcp_dstport":["18080"],"tcp_stream":["0"],"http2_type":["1","0"],"http2_streamid":["7","7"],"http2_length":["40","14"],"http2_flags_end_stream":["False","True"],"http2_data_data":["00000000090a05616c696365102a"],"http2_header_count":["6"],"http2_header_name":[":path",":method",":authority",":scheme","content-type","te"],"http2_header_value":["/grpc.Echo/Say","POST","127.0.0.1:18080","http","application/grpc","trailers"]}}',
    '{"timestamp":"1797717229035","layers":{"frame_number":["43"],"frame_time_epoch":["1797717229.035879000"],"ip_src":["127.0.0.1"],"ip_dst":["127.0.0.1"],"tcp_srcport":["18080"],"tcp_dstport":["55539"],"tcp_stream":["0"],"http2_type":["1","0"],"http2_streamid":["7","7"],"http2_length":["15","14"],"http2_flags_end_stream":["False","True"],"http2_data_data":["00000000090a05616c696365102a"],"http2_header_count":["3"],"http2_header_name":[":status","content-type","date"],"http2_header_value":["200","application/grpc","Sat, 19 Dec 2026 21:53:49 GMT"]}}',
    '{"timestamp":"1797717274997","layers":{"frame_number":["5"],"frame_time_epoch":["1797717274.997519000"],"ip_src":["127.0.0.1"],"ip_dst":["127.0.0.1"],"tcp_srcport":["55544"],"tcp_dstport":["18081"],"tcp_stream":["0"],"http2_type":["4","1"],"http2_streamid":["0","1"],"http2_length":["0","26"],"http2_flags_end_stream":["True"],"http2_header_count":["4"],"http2_header_name":[":path",":method",":authority",":scheme"],"http2_header_value":["/delayed-end","GET","127.0.0.1:18081","http"]}}',
    '{"timestamp":"1797717274999","layers":{"frame_number":["11"],"frame_time_epoch":["1797717274.999564000"],"ip_src":["127.0.0.1"],"ip_dst":["127.0.0.1"],"tcp_srcport":["18081"],"tcp_dstport":["55544"],"tcp_stream":["0"],"http2_type":["4","1","0"],"http2_streamid":["0","1","1"],"http2_length":["0","34","9"],"http2_flags_end_stream":["False","False"],"http2_data_data":["70617274206f6e6520"],"http2_header_count":["3"],"http2_header_name":[":status","content-type","date"],"http2_header_value":["200","text/plain","Sat, 19 Dec 2026 21:54:34 GMT"]}}',
    '{"timestamp":"1797717275050","layers":{"frame_number":["13"],"frame_time_epoch":["1797717275.050169000"],"ip_src":["127.0.0.1"],"ip_dst":["127.0.0.1"],"tcp_srcport":["18081"],"tcp_dstport":["55544"],"tcp_stream":["0"],"http2_type":["0"],"http2_streamid":["1"],"http2_length":["8"],"http2_flags_end_stream":["False"],"http2_data_data":["706172742074776f"]}}',
    '{"timestamp":"1797717275102","layers":{"frame_number":["15"],"frame_time_epoch":["1797717275.102627000"],"ip_src":["127.0.0.1"],"ip_dst":["127.0.0.1"],"tcp_srcport":["18081"],"tcp_dstport":["55544"],"tcp_stream":["0"],"http2_type":["0"],"http2_streamid":["1"],"http2_length":["0"],"http2_flags_end_stream":["True"],"http2_data_data":["70617274206f6e6520706172742074776f"],"http2_body_reassembled_length":["17"]}}',
    '{"timestamp":"1797717275104","layers":{"frame_number":["17"],"frame_time_epoch":["1797717275.104089000"],"ip_src":["127.0.0.1"],"ip_dst":["127.0.0.1"],"tcp_srcport":["55544"],"tcp_dstport":["18081"],"tcp_stream":["0"],"http2_type":["1"],"http2_streamid":["3"],"http2_length":["15"],"http2_flags_end_stream":["True"],"http2_header_count":["4"],"http2_header_name":[":path",":method",":authority",":scheme"],"http2_header_value":["/grpc-trailers","GET","127.0.0.1:18081","http"]}}',
    '{"timestamp":"1797717275104","layers":{"frame_number":["19"],"frame_time_epoch":["1797717275.104677000"],"ip_src":["127.0.0.1"],"ip_dst":["127.0.0.1"],"tcp_srcport":["18081"],"tcp_dstport":["55544"],"tcp_stream":["0"],"http2_type":["1","0"],"http2_streamid":["3","3"],"http2_length":["38","12"],"http2_flags_end_stream":["False","False"],"http2_data_data":["00000000070a03626f621007"],"http2_header_count":["3"],"http2_header_name":[":status","content-type","date"],"http2_header_value":["200","application/grpc","Sat, 19 Dec 2026 21:54:35 GMT"]}}',
    '{"timestamp":"1797717275156","layers":{"frame_number":["21"],"frame_time_epoch":["1797717275.156272000"],"ip_src":["127.0.0.1"],"ip_dst":["127.0.0.1"],"tcp_srcport":["18081"],"tcp_dstport":["55544"],"tcp_stream":["0"],"http2_type":["0"],"http2_streamid":["3"],"http2_length":["12"],"http2_flags_end_stream":["False"],"http2_data_data":["00000000070a03626f621007"]}}',
    '{"timestamp":"1797717275207","layers":{"frame_number":["23"],"frame_time_epoch":["1797717275.207019000"],"ip_src":["127.0.0.1"],"ip_dst":["127.0.0.1"],"tcp_srcport":["18081"],"tcp_dstport":["55544"],"tcp_stream":["0"],"http2_type":["1"],"http2_streamid":["3"],"http2_length":["26"],"http2_flags_end_stream":["True"],"http2_header_count":["2"],"http2_header_name":["grpc-status","grpc-message"],"http2_header_value":["0","OK"]}}',
  ],
  // TCP, UDP and ICMP built with a script: a connection that closes, one refused, one
  // never answered, one open before the capture and reset, a UDP flow, two pings (one
  // answered), a UDP packet to a closed port, and a DNS query.
  connections: [
    '{"timestamp":"1000009","layers":{"frame_number":["1"],"frame_time_epoch":["1000.009999000"],"ip_src":["10.0.0.1"],"ip_dst":["10.0.0.2"],"tcp_srcport":["40000"],"tcp_dstport":["5432"],"tcp_stream":["0"],"tcp_seq":["0"],"tcp_ack":["0"],"tcp_len":["0"],"tcp_flags_syn":["True"],"tcp_flags_ack":["False"],"tcp_flags_fin":["False"],"tcp_flags_reset":["False"]}}',
    '{"timestamp":"1000019","layers":{"frame_number":["2"],"frame_time_epoch":["1000.019999000"],"ip_src":["10.0.0.2"],"ip_dst":["10.0.0.1"],"tcp_srcport":["5432"],"tcp_dstport":["40000"],"tcp_stream":["0"],"tcp_seq":["0"],"tcp_ack":["1"],"tcp_len":["0"],"tcp_flags_syn":["True"],"tcp_flags_ack":["True"],"tcp_flags_fin":["False"],"tcp_flags_reset":["False"]}}',
    '{"timestamp":"1000039","layers":{"frame_number":["4"],"frame_time_epoch":["1000.039999000"],"ip_src":["10.0.0.1"],"ip_dst":["10.0.0.2"],"tcp_srcport":["40000"],"tcp_dstport":["5432"],"tcp_stream":["0"],"tcp_seq":["1"],"tcp_ack":["1"],"tcp_len":["30"],"tcp_flags_syn":["False"],"tcp_flags_ack":["True"],"tcp_flags_fin":["False"],"tcp_flags_reset":["False"]}}',
    '{"timestamp":"1000049","layers":{"frame_number":["5"],"frame_time_epoch":["1000.049999000"],"ip_src":["10.0.0.2"],"ip_dst":["10.0.0.1"],"tcp_srcport":["5432"],"tcp_dstport":["40000"],"tcp_stream":["0"],"tcp_seq":["1"],"tcp_ack":["31"],"tcp_len":["200"],"tcp_flags_syn":["False"],"tcp_flags_ack":["True"],"tcp_flags_fin":["False"],"tcp_flags_reset":["False"]}}',
    '{"timestamp":"1000069","layers":{"frame_number":["7"],"frame_time_epoch":["1000.069999000"],"ip_src":["10.0.0.1"],"ip_dst":["10.0.0.2"],"tcp_srcport":["40000"],"tcp_dstport":["5432"],"tcp_stream":["0"],"tcp_seq":["41"],"tcp_ack":["201"],"tcp_len":["0"],"tcp_flags_syn":["False"],"tcp_flags_ack":["True"],"tcp_flags_fin":["True"],"tcp_flags_reset":["False"]}}',
    '{"timestamp":"1000079","layers":{"frame_number":["8"],"frame_time_epoch":["1000.079999000"],"ip_src":["10.0.0.2"],"ip_dst":["10.0.0.1"],"tcp_srcport":["5432"],"tcp_dstport":["40000"],"tcp_stream":["0"],"tcp_seq":["201"],"tcp_ack":["42"],"tcp_len":["0"],"tcp_flags_syn":["False"],"tcp_flags_ack":["True"],"tcp_flags_fin":["True"],"tcp_flags_reset":["False"]}}',
    '{"timestamp":"1000099","layers":{"frame_number":["10"],"frame_time_epoch":["1000.099999000"],"ip_src":["10.0.0.1"],"ip_dst":["10.0.0.3"],"tcp_srcport":["40001"],"tcp_dstport":["6379"],"tcp_stream":["1"],"tcp_seq":["0"],"tcp_ack":["0"],"tcp_len":["0"],"tcp_flags_syn":["True"],"tcp_flags_ack":["False"],"tcp_flags_fin":["False"],"tcp_flags_reset":["False"]}}',
    '{"timestamp":"1000109","layers":{"frame_number":["11"],"frame_time_epoch":["1000.109999000"],"ip_src":["10.0.0.3"],"ip_dst":["10.0.0.1"],"tcp_srcport":["6379"],"tcp_dstport":["40001"],"tcp_stream":["1"],"tcp_seq":["1"],"tcp_ack":["1"],"tcp_len":["0"],"tcp_flags_syn":["False"],"tcp_flags_ack":["True"],"tcp_flags_fin":["False"],"tcp_flags_reset":["True"]}}',
    '{"timestamp":"1000119","layers":{"frame_number":["12"],"frame_time_epoch":["1000.119999000"],"ip_src":["10.0.0.1"],"ip_dst":["10.0.0.3"],"tcp_srcport":["40002"],"tcp_dstport":["9999"],"tcp_stream":["2"],"tcp_seq":["0"],"tcp_ack":["0"],"tcp_len":["0"],"tcp_flags_syn":["True"],"tcp_flags_ack":["False"],"tcp_flags_fin":["False"],"tcp_flags_reset":["False"]}}',
    '{"timestamp":"1001119","layers":{"frame_number":["13"],"frame_time_epoch":["1001.119999000"],"ip_src":["10.0.0.1"],"ip_dst":["10.0.0.3"],"tcp_srcport":["40002"],"tcp_dstport":["9999"],"tcp_stream":["2"],"tcp_seq":["0"],"tcp_ack":["0"],"tcp_len":["0"],"tcp_flags_syn":["True"],"tcp_flags_ack":["False"],"tcp_flags_fin":["False"],"tcp_flags_reset":["False"]}}',
    '{"timestamp":"1001129","layers":{"frame_number":["14"],"frame_time_epoch":["1001.129999000"],"ip_src":["10.0.0.1"],"ip_dst":["10.0.0.2"],"tcp_srcport":["40003"],"tcp_dstport":["5432"],"tcp_stream":["3"],"tcp_seq":["1"],"tcp_ack":["1"],"tcp_len":["20"],"tcp_flags_syn":["False"],"tcp_flags_ack":["True"],"tcp_flags_fin":["False"],"tcp_flags_reset":["False"]}}',
    '{"timestamp":"1001139","layers":{"frame_number":["15"],"frame_time_epoch":["1001.139999000"],"ip_src":["10.0.0.2"],"ip_dst":["10.0.0.1"],"tcp_srcport":["5432"],"tcp_dstport":["40003"],"tcp_stream":["3"],"tcp_seq":["1"],"tcp_ack":["21"],"tcp_len":["50"],"tcp_flags_syn":["False"],"tcp_flags_ack":["True"],"tcp_flags_fin":["False"],"tcp_flags_reset":["False"]}}',
    '{"timestamp":"1001149","layers":{"frame_number":["16"],"frame_time_epoch":["1001.149999000"],"ip_src":["10.0.0.1"],"ip_dst":["10.0.0.2"],"tcp_srcport":["40003"],"tcp_dstport":["5432"],"tcp_stream":["3"],"tcp_seq":["21"],"tcp_ack":["51"],"tcp_len":["0"],"tcp_flags_syn":["False"],"tcp_flags_ack":["True"],"tcp_flags_fin":["False"],"tcp_flags_reset":["True"]}}',
    '{"timestamp":"1001159","layers":{"frame_number":["17"],"frame_time_epoch":["1001.159999000"],"ip_src":["10.0.0.1"],"ip_dst":["10.0.0.3"],"udp_srcport":["5000"],"udp_dstport":["8125"],"udp_stream":["0"],"udp_length":["13"]}}',
    '{"timestamp":"1001169","layers":{"frame_number":["18"],"frame_time_epoch":["1001.169999000"],"ip_src":["10.0.0.1"],"ip_dst":["10.0.0.3"],"udp_srcport":["5000"],"udp_dstport":["8125"],"udp_stream":["0"],"udp_length":["13"]}}',
    '{"timestamp":"1001179","layers":{"frame_number":["19"],"frame_time_epoch":["1001.179999000"],"ip_src":["10.0.0.1"],"ip_dst":["10.0.0.2"],"icmp_type":["8"],"icmp_code":["0"],"icmp_ident":["7"],"icmp_seq":["1"]}}',
    '{"timestamp":"1001181","layers":{"frame_number":["20"],"frame_time_epoch":["1001.181999000"],"ip_src":["10.0.0.2"],"ip_dst":["10.0.0.1"],"icmp_type":["0"],"icmp_code":["0"],"icmp_ident":["7"],"icmp_seq":["1"],"icmp_resp_to":["19"],"icmp_resptime":["2"]}}',
    '{"timestamp":"1001191","layers":{"frame_number":["21"],"frame_time_epoch":["1001.191999000"],"ip_src":["10.0.0.1"],"ip_dst":["10.0.0.3"],"icmp_type":["8"],"icmp_code":["0"],"icmp_ident":["8"],"icmp_seq":["1"]}}',
    '{"timestamp":"1001201","layers":{"frame_number":["22"],"frame_time_epoch":["1001.201999000"],"ip_src":["10.0.0.1"],"ip_dst":["10.0.0.2"],"udp_srcport":["5001"],"udp_dstport":["9000"],"udp_stream":["1"],"udp_length":["13"]}}',
    '{"timestamp":"1001211","layers":{"frame_number":["23"],"frame_time_epoch":["1001.211999000"],"ip_src":["10.0.0.2","10.0.0.1"],"ip_dst":["10.0.0.1","10.0.0.2"],"udp_srcport":["5001"],"udp_dstport":["9000"],"udp_stream":["1"],"udp_length":["13"],"icmp_type":["3"],"icmp_code":["3"]}}',
    '{"timestamp":"1001221","layers":{"frame_number":["24"],"frame_time_epoch":["1001.221999000"],"ip_src":["10.0.0.1"],"ip_dst":["10.0.0.2"],"udp_srcport":["5353"],"udp_dstport":["53"],"udp_stream":["2"],"udp_length":["37"],"dns_flags_response":["False"],"dns_qry_name":["example.com"],"dns_qry_type":["1"]}}',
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

describe("HTTP/2 bodies", () => {
  const [post, gzip, grpc, pieces, streamed] = decode(tsharkOutput.http2Bodies);

  it("shows request and response bodies", () => {
    expect(post).toMatchObject({ method: "POST", path: "/api/orders", status: 201 });
    expect(post.requestBody).toEqual({
      text: '{"item":"book","qty":2,"password":"s3cret"}',
      size: 43,
      truncated: false,
      binary: false,
    });
    expect(post.responseBody?.text).toMatch(/^\{"got":/);
  });

  it("decompresses a body by its content encoding", () => {
    expect(gzip.responseBody).toEqual({
      text: '{"hello":"gzipped","n":1}',
      size: 25,
      truncated: false,
      binary: false,
      decodedFrom: "gzip",
      compressedSize: 45,
    });
  });

  it("reads gRPC messages field by field", () => {
    expect(grpc.requestBody).toMatchObject({ grpcMessages: 1, text: 'message 1, 9 bytes\n  1: "alice"\n  2: 42' });
  });

  it("puts a body sent in several frames together", () => {
    expect(pieces).toMatchObject({ path: "/delayed-end", responseBody: { text: "part one part two", size: 17 } });
    expect(pieces.responseBody?.partial).toBeUndefined();
  });

  it("ends a body on the trailers that end its stream", () => {
    expect(streamed.responseBody).toMatchObject({ grpcMessages: 2, size: 24 });
    expect(streamed.responseBody?.partial).toBeUndefined();
  });

  it("shows a body that is still being sent as partial", () => {
    // Without the frame that ends the stream.
    const [unfinished] = decode(
      tsharkOutput.http2Bodies.filter((line) => !line.includes('"http2_body_reassembled_length":["17"]')),
    ).filter((each) => each.path === "/delayed-end");

    expect(unfinished.responseBody).toMatchObject({ text: "part one part two", partial: true });
  });

  const request = (stream: string, path: string) =>
    packet({
      frame_number: [String(Number(stream) * 100)],
      ip_src: ["10.0.0.1"],
      ip_dst: ["10.0.0.2"],
      tcp_srcport: ["40000"],
      tcp_dstport: ["8080"],
      tcp_stream: ["0"],
      http2_type: ["1"],
      http2_streamid: [stream],
      http2_length: ["10"],
      http2_flags_end_stream: ["False"],
      http2_header_count: ["2"],
      http2_header_name: [":method", ":path"],
      http2_header_value: ["POST", path],
    });
  const data = (frame: string, layers: Record<string, string[]>) =>
    packet({
      frame_number: [frame],
      ip_src: ["10.0.0.1"],
      ip_dst: ["10.0.0.2"],
      tcp_srcport: ["40000"],
      tcp_dstport: ["8080"],
      tcp_stream: ["0"],
      ...layers,
    });
  const hex = (text: string) => Buffer.from(text).toString("hex");

  it("gives each stream of a packet its own frames", () => {
    const [a, b] = decode([
      request("1", "/a"),
      request("3", "/b"),
      data("1000", {
        http2_type: ["0", "0", "0"],
        http2_streamid: ["1", "3", "1"],
        http2_length: ["3", "3", "0"],
        http2_flags_end_stream: ["False", "True", "True"],
        http2_data_data: [hex("one"), hex("two")],
      }),
    ]);

    expect(a.requestBody).toMatchObject({ text: "one", size: 3 });
    expect(b.requestBody).toMatchObject({ text: "two", size: 3 });
    expect(a.requestBody?.partial).toBeUndefined();
  });

  it("takes the body tshark put together on the frame that ends the stream", () => {
    const [entry] = decode([
      request("1", "/a"),
      data("200", {
        http2_type: ["0"],
        http2_streamid: ["1"],
        http2_length: ["4"],
        http2_flags_end_stream: ["False"],
        http2_data_data: [hex("abcd")],
      }),
      data("300", {
        http2_type: ["0"],
        http2_streamid: ["1"],
        http2_length: ["2"],
        http2_flags_end_stream: ["True"],
        http2_data_data: [hex("abcdef")],
        http2_body_reassembled_length: ["6"],
      }),
    ]);

    expect(entry.requestBody).toMatchObject({ text: "abcdef", size: 6 });
  });

  it("marks bodies whose frames cannot be told apart", () => {
    const [a, b] = decode([
      request("1", "/a"),
      request("3", "/b"),
      data("1000", {
        http2_type: ["0", "0"],
        http2_streamid: ["1", "3"],
        http2_length: ["3", "3"],
        http2_flags_end_stream: ["False", "True"],
        // One value for two frames.
        http2_data_data: [hex("one")],
      }),
    ]);

    expect(a.requestBody).toBeUndefined();
    expect(b.requestBody).toBeUndefined();

    const [c] = decode([
      request("1", "/a"),
      data("200", {
        http2_type: ["0"],
        http2_streamid: ["1"],
        http2_length: ["3"],
        http2_flags_end_stream: ["False"],
        http2_data_data: [hex("one")],
      }),
      data("300", {
        http2_type: ["0", "0"],
        http2_streamid: ["1", "1"],
        http2_length: ["3", "3"],
        http2_flags_end_stream: ["False", "True"],
        http2_data_data: [hex("two")],
      }),
    ]);

    expect(c.requestBody).toMatchObject({ text: "one", size: 3, partial: true });
  });

  it("keeps only the start of a large body, and still counts all of it", () => {
    const decoder = new TrafficDecoder({ maxBodyBytes: 4 });
    const chunk = (frame: string, end: boolean) =>
      data(frame, {
        http2_type: ["0"],
        http2_streamid: ["1"],
        http2_length: ["3"],
        http2_flags_end_stream: [end ? "True" : "False"],
        http2_data_data: [hex("abc")],
      });
    const [entry] = decode([request("1", "/a"), chunk("200", false), chunk("300", false), chunk("400", true)], decoder);

    expect(entry.requestBody).toEqual({ text: "abca", size: 9, truncated: true, binary: false });
  });

  it("ignores DATA frames of streams whose headers were not seen", () => {
    expect(
      decode([
        data("1", {
          http2_type: ["0"],
          http2_streamid: ["1"],
          http2_length: ["3"],
          http2_flags_end_stream: ["True"],
          http2_data_data: [hex("one")],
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

describe("connections", () => {
  let now: number;
  let decoder: TrafficDecoder;

  beforeEach(() => {
    now = 0;
    decoder = new TrafficDecoder({ now: () => now });
  });

  // Unlike decode(), keeps the changes for takeChanges().
  const feed = (lines: string[]) => lines.forEach((line) => decoder.handleLine(line));

  const tcp = (
    frame: number,
    from: [string, number],
    to: [string, number],
    flags: string,
    seq: number,
    ack: number,
    length = 0,
    extra: Record<string, string[]> = {},
  ) =>
    packet({
      frame_number: [String(frame)],
      frame_time_epoch: [String(1000 + frame / 100)],
      ip_src: [from[0]],
      ip_dst: [to[0]],
      tcp_srcport: [String(from[1])],
      tcp_dstport: [String(to[1])],
      tcp_stream: ["0"],
      tcp_seq: [String(seq)],
      tcp_ack: [String(ack)],
      tcp_len: [String(length)],
      tcp_flags_syn: [String(flags.includes("S"))],
      tcp_flags_ack: [String(flags.includes("A"))],
      tcp_flags_fin: [String(flags.includes("F"))],
      tcp_flags_reset: [String(flags.includes("R"))],
      ...extra,
    });
  const client: [string, number] = ["10.0.0.1", 40000];
  const server: [string, number] = ["10.0.0.2", 5432];

  it("shows TCP connections and UDP flows with how much each side sent, and how they ended", () => {
    now = pingTimeoutMs;

    expect(decode(tsharkOutput.connections, decoder).filter((entry) => entry.protocol !== "ICMP")).toEqual([
      expect.objectContaining({
        protocol: "TCP",
        client: { ip: "10.0.0.1", port: 40000 },
        server: { ip: "10.0.0.2", port: 5432 },
        bytesSent: 40,
        bytesReceived: 200,
        connectionState: "closed",
      }),
      expect.objectContaining({
        protocol: "TCP",
        server: { ip: "10.0.0.3", port: 6379 },
        bytesSent: 0,
        bytesReceived: 0,
        connectionState: "refused",
      }),
      expect.objectContaining({
        protocol: "TCP",
        server: { ip: "10.0.0.3", port: 9999 },
        connectionState: "no answer",
      }),
      // Open before the capture: the side with the higher port is taken for the client.
      expect.objectContaining({
        protocol: "TCP",
        client: { ip: "10.0.0.1", port: 40003 },
        server: { ip: "10.0.0.2", port: 5432 },
        bytesSent: 20,
        bytesReceived: 50,
        connectionState: "reset by client",
      }),
      expect.objectContaining({
        protocol: "UDP",
        client: { ip: "10.0.0.1", port: 5000 },
        server: { ip: "10.0.0.3", port: 8125 },
        bytesSent: 10,
        bytesReceived: 0,
      }),
      expect.objectContaining({ protocol: "UDP", server: { ip: "10.0.0.2", port: 9000 }, bytesSent: 5 }),
      // A DNS query is shown as one, not as a UDP flow too.
      expect.objectContaining({ protocol: "DNS", query: "example.com" }),
    ]);
  });

  it("pairs a ping with its answer, and says the one not answered was not, once it is late", () => {
    decode(tsharkOutput.connections, decoder);

    const pings = () => decoder.snapshot().entries.filter((entry) => entry.icmpMessage?.startsWith("ping"));

    expect(pings()).toEqual([
      expect.objectContaining({
        client: { ip: "10.0.0.1", port: 0 },
        server: { ip: "10.0.0.2", port: 0 },
        icmpMessage: "ping (id 7, seq 1)",
        replied: true,
        durationMs: 2,
      }),
      expect.objectContaining({ server: { ip: "10.0.0.3", port: 0 }, icmpMessage: "ping (id 8, seq 1)" }),
    ]);
    expect(pings()[1].replied).toBeUndefined();

    now = pingTimeoutMs;
    decoder.takeChanges();

    expect(pings()[1].replied).toBe(false);
  });

  it("shows an ICMP error as being about the packet it quotes, reported by who sent it", () => {
    expect(decode(tsharkOutput.connections, decoder)).toContainEqual(
      expect.objectContaining({
        protocol: "ICMP",
        client: { ip: "10.0.0.1", port: 5001 },
        server: { ip: "10.0.0.2", port: 9000 },
        icmpMessage: "port unreachable",
        reportedBy: "10.0.0.2",
      }),
    );
  });

  it("shows a TCP connection that carries data only once it has for a while without being decoded", () => {
    feed([
      tcp(1, client, server, "S", 0, 0),
      tcp(2, server, client, "SA", 0, 1),
      tcp(3, client, server, "PA", 1, 1, 30),
    ]);

    expect(decoder.takeChanges().entries).toEqual([]);

    now = undecodedConnectionMs;

    expect(decoder.takeChanges().entries).toEqual([
      expect.objectContaining({ protocol: "TCP", bytesSent: 30, bytesReceived: 0, connectionState: "open" }),
    ]);

    // Later packets update it, as far as their numbers tell.
    feed([tcp(64, server, client, "A", 501, 31)]);

    expect(decoder.takeChanges().entries).toEqual([
      expect.objectContaining({ bytesSent: 30, bytesReceived: 500, connectionState: "open" }),
    ]);
  });

  it("does not count a FIN as data, nor the packets a side sends after it", () => {
    feed([
      tcp(1, client, server, "S", 0, 0),
      tcp(2, server, client, "SA", 0, 1),
      tcp(3, server, client, "FA", 1, 1),
      tcp(4, client, server, "FA", 1, 2),
      // The server acknowledges the client's FIN, one past its own.
      tcp(5, server, client, "A", 2, 2),
    ]);

    expect(decoder.takeChanges().entries).toEqual([
      expect.objectContaining({ bytesSent: 0, bytesReceived: 0, connectionState: "closed" }),
    ]);
  });

  it("counts nothing for an idle connection open before the capture, whose numbers may be off by one", () => {
    // Real tshark numbering: the first packet it saw was a keep-alive probe,
    // one byte back, so the FIN of a side that sent nothing since is at 2.
    feed([tcp(1, client, server, "FA", 2, 2), tcp(2, server, client, "FA", 2, 3)]);

    expect(decoder.takeChanges().entries).toEqual([
      expect.objectContaining({ bytesSent: 0, bytesReceived: 0, connectionState: "closed" }),
    ]);
  });

  it("gives no entry of its own to a connection whose traffic is decoded, even as it closes", () => {
    const request = {
      http_request_method: ["GET"],
      http_request_uri: ["/"],
      http_request_line: ["Host: web\r\n"],
    };

    const entries = decode(
      [
        tcp(1, client, server, "S", 0, 0),
        tcp(2, server, client, "SA", 0, 1),
        tcp(3, client, server, "PA", 1, 1, 30, request),
        tcp(4, client, server, "FA", 31, 1),
        tcp(5, server, client, "FA", 1, 32),
      ],
      decoder,
    );

    now = undecodedConnectionMs;
    decoder.takeChanges();

    expect(decoder.snapshot().entries.map((entry) => entry.protocol)).toEqual(["HTTP/1"]);
    expect(entries).toHaveLength(1);
  });

  it("forgets the connections of a tshark that started over, whose stream numbers mean others now", () => {
    feed([tcp(10, client, server, "S", 0, 0), tcp(11, server, client, "SA", 0, 1)]);
    // A new connection on stream 0, after the reset: not the one before.
    feed([tcp(1, ["10.0.0.1", 40009], server, "S", 0, 0), tcp(2, server, ["10.0.0.1", 40009], "RA", 0, 1)]);

    expect(decoder.takeChanges().entries).toEqual([
      expect.objectContaining({ client: { ip: "10.0.0.1", port: 40009 }, connectionState: "refused" }),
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
