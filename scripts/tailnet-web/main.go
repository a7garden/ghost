package main

import (
	"context"
	"crypto/tls"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"net/netip"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/miekg/dns"
	"tailscale.com/tsnet"
)

const (
	webHost   = "ghost.a7garden.com"
	webFQDN   = webHost + "."
	tailnetUI = "https://macstudio.tail1d0d8d.ts.net:8443"
)

func redirect(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if !strings.EqualFold(strings.TrimSuffix(r.Host, ":443"), webHost) {
		http.Error(w, "unknown host", http.StatusMisdirectedRequest)
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	w.Header().Set("Referrer-Policy", "no-referrer")
	http.Redirect(w, r, tailnetUI+r.URL.RequestURI(), http.StatusFound)
}

// Answer only the split-DNS hostname. In particular, do not return public
// HTTPS records whose IP hints could send a tailnet client to Cloudflare.
func dnsAnswer(query *dns.Msg, v4, v6 netip.Addr) *dns.Msg {
	reply := new(dns.Msg).SetReply(query)
	if len(query.Question) != 1 {
		reply.Rcode = dns.RcodeFormatError
		return reply
	}
	q := query.Question[0]
	if q.Qclass != dns.ClassINET || !strings.EqualFold(q.Name, webFQDN) {
		reply.Rcode = dns.RcodeRefused
		return reply
	}
	reply.Authoritative = true
	header := dns.RR_Header{Name: q.Name, Rrtype: q.Qtype, Class: dns.ClassINET, Ttl: 60}
	switch {
	case q.Qtype == dns.TypeA && v4.IsValid():
		reply.Answer = []dns.RR{&dns.A{Hdr: header, A: net.IP(v4.AsSlice())}}
	case q.Qtype == dns.TypeAAAA && v6.IsValid():
		reply.Answer = []dns.RR{&dns.AAAA{Hdr: header, AAAA: net.IP(v6.AsSlice())}}
	}
	return reply
}

func serve(ctx context.Context, dir, certFile, keyFile string) error {
	tailnet := &tsnet.Server{Dir: dir, Hostname: "ghost-web"}
	defer tailnet.Close()
	if _, err := tailnet.Up(ctx); err != nil {
		return err
	}

	certificate, err := tls.LoadX509KeyPair(certFile, keyFile)
	if err != nil {
		return err
	}
	if err := certificate.Leaf.VerifyHostname(webHost); err != nil {
		return err
	}

	web, err := tailnet.Listen("tcp", ":443")
	if err != nil {
		return err
	}
	defer web.Close()
	stream, err := tailnet.Listen("tcp", ":53")
	if err != nil {
		return err
	}
	defer stream.Close()
	v4, v6 := tailnet.TailscaleIPs()
	// Tailscale's restricted resolver points at this node's IPv4 address.
	// The DNS answer can still direct dual-stack clients to its IPv6 HTTPS listener.
	packets, err := tailnet.ListenPacket("udp4", netip.AddrPortFrom(v4, 53).String())
	if err != nil {
		return err
	}
	defer packets.Close()

	dnsHandler := dns.HandlerFunc(func(w dns.ResponseWriter, query *dns.Msg) {
		_ = w.WriteMsg(dnsAnswer(query, v4, v6))
	})
	tcpDNS := &dns.Server{Listener: stream, Handler: dnsHandler}
	udpDNS := &dns.Server{PacketConn: packets, Handler: dnsHandler}
	https := &http.Server{
		Handler:           http.HandlerFunc(redirect),
		ReadHeaderTimeout: 5 * time.Second,
		WriteTimeout:      10 * time.Second,
		IdleTimeout:       30 * time.Second,
		TLSConfig:         &tls.Config{Certificates: []tls.Certificate{certificate}},
	}
	errs := make(chan error, 3)
	go func() { errs <- tcpDNS.ActivateAndServe() }()
	go func() { errs <- udpDNS.ActivateAndServe() }()
	go func() { errs <- https.ServeTLS(web, "", "") }()
	log.Printf("serving %s on %v / %v", webHost, v4, v6)
	select {
	case <-ctx.Done():
		return nil
	case err := <-errs:
		return fmt.Errorf("listener stopped: %w", err)
	}
}

func main() {
	dir := flag.String("state", "", "private Tailscale state directory")
	cert := flag.String("cert", "", "PEM certificate chain for "+webHost)
	key := flag.String("key", "", "PEM private key")
	flag.Parse()
	if *dir == "" || *cert == "" || *key == "" {
		flag.Usage()
		os.Exit(2)
	}
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	if err := serve(ctx, *dir, *cert, *key); err != nil && ctx.Err() == nil {
		log.Fatal(err)
	}
}
