package main

import (
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/SyngUp/amcore-hiro-go/recognize"
)

// excerpt 是一段有特征可查的噪声
func excerpt(seconds int) string {
	raw := make([]byte, seconds*recognize.TargetSampleRate*2)
	state := uint32(345)
	for i := 0; i < len(raw); i += 2 {
		state = state*1664525 + 1013904223
		binary.LittleEndian.PutUint16(raw[i:], uint16(int16(state>>17)-16384))
	}
	return base64.StdEncoding.EncodeToString(raw)
}

type shazam func(*http.Request) (int, string)

func (s shazam) RoundTrip(req *http.Request) (*http.Response, error) {
	status, body := s(req)
	if status == 0 {
		return nil, errors.New("connection reset")
	}
	return &http.Response{Request: req, StatusCode: status, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(body))}, nil
}

const shazamHit = `{"matches":[{"offset":45.25}],"track":{"title":"红豆","subtitle":"王菲","isrc":"HKA819801091",
	"hub":{"actions":[{"type":"applemusicplay","id":"965771855"}]},
	"sections":[{"type":"SONG","metadata":[{"title":"Album","text":"唱游"}]}]}}`

func TestRecognizeSendsOnlyTheFingerprint(t *testing.T) {
	attempts := 0
	pcm := excerpt(12)
	got, code := ask(t, shazam(func(req *http.Request) (int, string) {
		// 第一次断开后重发，正文要完整
		if attempts++; attempts == 1 {
			_, _ = io.Copy(io.Discard, req.Body)
			return 0, ""
		}
		var sent struct {
			Signature struct {
				URI      string `json:"uri"`
				SampleMS int    `json:"samplems"`
			} `json:"signature"`
		}
		raw, _ := io.ReadAll(req.Body)
		if err := json.Unmarshal(raw, &sent); err != nil || sent.Signature.SampleMS != 12000 ||
			!strings.HasPrefix(sent.Signature.URI, recognize.SignatureURIPrefix) {
			t.Errorf("body = %.200s, %v", raw, err)
		}
		if len(raw) > len(pcm)/10 || strings.Contains(string(raw), pcm[:64]) {
			t.Errorf("body holds %d bytes for %d bytes of audio", len(raw), len(pcm))
		}
		return 200, shazamHit
	}), "recognize", `{"pcm":"`+pcm+`"}`)
	if code != "" || attempts != 2 {
		t.Fatalf("code %q after %d attempts", code, attempts)
	}
	for key, want := range map[string]any{
		"title": "红豆", "artist": "王菲", "album": "唱游", "isrc": "HKA819801091", "appleId": "965771855", "offsetMs": 45250.0,
	} {
		if got[key] != want {
			t.Errorf("%s = %v, want %v", key, got[key], want)
		}
	}
}

func TestRecognizeWithoutMatch(t *testing.T) {
	silence := base64.StdEncoding.EncodeToString(make([]byte, 3*recognize.TargetSampleRate*2))
	for name, item := range map[string]struct {
		pcm    string
		status int
		body   string
		code   string
		calls  int
	}{
		"没有认出": {excerpt(3), 200, `{"matches":[]}`, "", 1},
		"静音":   {silence, 200, shazamHit, "", 0},
		"太短":   {excerpt(2), 200, shazamHit, codeInvalid, 0},
		"太长":   {excerpt(13), 200, shazamHit, codeInvalid, 0},
		"限流":   {excerpt(3), 429, ``, codeRateLimited, 1},
		"上游故障": {excerpt(3), 500, ``, codeUnavailable, 1},
	} {
		calls := 0
		got, code := ask(t, shazam(func(*http.Request) (int, string) {
			calls++
			return item.status, item.body
		}), "recognize", `{"pcm":"`+item.pcm+`"}`)
		if got != nil || code != item.code || calls != item.calls {
			t.Errorf("%s: got %v, code %q, calls %d", name, got, code, calls)
		}
	}
}
