package main

import (
	"net/http"
	"net/http/httptest"
	"net/netip"
	"testing"

	"github.com/miekg/dns"
)

func TestSplitDNS(t *testing.T) {
	v4 := netip.MustParseAddr("100.64.0.2")
	v6 := netip.MustParseAddr("fd7a:115c:a1e0::2")
	for _, tt := range []struct {
		name string
		kind uint16
		code int
		ip   netip.Addr
	}{
		{"Ghost.a7garden.com.", dns.TypeA, dns.RcodeSuccess, v4},
		{webFQDN, dns.TypeAAAA, dns.RcodeSuccess, v6},
		{webFQDN, dns.TypeHTTPS, dns.RcodeSuccess, netip.Addr{}},
		{"other.a7garden.com.", dns.TypeA, dns.RcodeRefused, netip.Addr{}},
	} {
		t.Run(tt.name+dns.TypeToString[tt.kind], func(t *testing.T) {
			reply := dnsAnswer(new(dns.Msg).SetQuestion(tt.name, tt.kind), v4, v6)
			if reply.Rcode != tt.code {
				t.Fatalf("rcode %d, want %d", reply.Rcode, tt.code)
			}
			var got netip.Addr
			for _, rr := range reply.Answer {
				switch rr := rr.(type) {
				case *dns.A:
					got, _ = netip.AddrFromSlice(rr.A)
				case *dns.AAAA:
					got, _ = netip.AddrFromSlice(rr.AAAA)
				default:
					t.Fatalf("unexpected answer: %v", rr)
				}
			}
			if got.Unmap() != tt.ip {
				t.Fatalf("answer %v, want %v", got, tt.ip)
			}
		})
	}
}

func TestTailnetEntry(t *testing.T) {
	for _, tt := range []struct {
		method string
		host   string
		status int
		want   string
	}{
		{"GET", webHost, http.StatusFound, tailnetUI + "/project/a%2Fb?tab=work"},
		{"HEAD", webHost + ":443", http.StatusFound, tailnetUI + "/project/a%2Fb?tab=work"},
		{"POST", webHost, http.StatusMethodNotAllowed, ""},
		{"GET", "other.a7garden.com", http.StatusMisdirectedRequest, ""},
	} {
		t.Run(tt.method+tt.host, func(t *testing.T) {
			req := httptest.NewRequest(tt.method, "https://"+tt.host+"/project/a%2Fb?tab=work", nil)
			res := httptest.NewRecorder()
			redirect(res, req)
			if res.Code != tt.status || res.Header().Get("Location") != tt.want {
				t.Fatalf("response %d %q, want %d %q", res.Code, res.Header().Get("Location"), tt.status, tt.want)
			}
		})
	}
}
