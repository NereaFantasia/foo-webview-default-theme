package main

import (
	"fmt"
	"net/http"
	"testing"
)

func TestTransitionCarriesTheAnswersVerbatim(t *testing.T) {
	answer := func(body string) func(*http.Request) (int, string) {
		return func(req *http.Request) (int, string) {
			if req.URL.Query().Has("format[resources]") {
				t.Errorf("query = %v", req.URL.Query())
			}
			return 200, body
		}
	}
	apple := map[string]func(*http.Request) (int, string){
		"/v1/catalog/cn/songs/9/audio-analysis":  answer(`{"data":[{"attributes":{"bpm":{"main":68}}}]}`),
		"/v1/catalog/cn/songs/9/flexml-analysis": answer(`{"data":[{"type":"flexml-analysis"}]}`),
		"/v1/catalog/cn/songs/9":                 answer(`{"data":[{"id":"9","relationships":{"raw-genres":{"data":[{"id":"14"}]}}}]}`),
	}
	got, code := ask(t, newApple(apple), "transition", songCall)
	if code != "" || fmt.Sprint(got["audio"]) != "map[data:[map[attributes:map[bpm:map[main:68]]]]]" ||
		fmt.Sprint(got["flex"]) != "map[data:[map[type:flexml-analysis]]]" || at(got["song"], "id") != "9" {
		t.Fatalf("got %v, code %q", got, code)
	}

	// 进出点没有时照样答拍点，拍点没有时才算没有
	apple["/v1/catalog/cn/songs/9/flexml-analysis"] = func(*http.Request) (int, string) { return 404, `{"errors":[{"status":"404"}]}` }
	if got, code = ask(t, newApple(apple), "transition", songCall); code != "" || got["audio"] == nil || got["flex"] != nil {
		t.Fatalf("without flex: %v, code %q", got, code)
	}
	apple["/v1/catalog/cn/songs/9/audio-analysis"] = apple["/v1/catalog/cn/songs/9/flexml-analysis"]
	if _, code = ask(t, newApple(apple), "transition", songCall); code != codeNotFound {
		t.Fatalf("without audio: code %q", code)
	}
}
