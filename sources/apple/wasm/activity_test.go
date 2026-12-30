package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"testing"
	"time"
)

type sentPlay struct {
	Event     int               `json:"event-type"`
	IDs       map[string]string `json:"ids"`
	Start     int64             `json:"start-position-in-milliseconds"`
	End       int64             `json:"end-position-in-milliseconds"`
	Reason    int               `json:"end-reason-type"`
	Age       int64             `json:"milliseconds-since-play"`
	Container int               `json:"container-type"`
	Album     map[string]string `json:"container-ids"`
}

// recorder 收下提交的事件，前 failures 次答 500
func recorder(t *testing.T, sent *[]sentPlay, failures int) *apple {
	return newApple(map[string]func(*http.Request) (int, string){
		storefrontPath: reply(200, `{"data":[{"id":"cn","attributes":{"defaultLanguageTag":"zh-Hans-CN"}}]}`),
		activityPath: func(req *http.Request) (int, string) {
			if req.URL.Host != activityHost || req.Method != http.MethodPost || req.Header.Get("Media-User-Token") != userToken {
				t.Errorf("%s %s, user token %q", req.Method, req.URL, req.Header.Get("Media-User-Token"))
			}
			var body struct {
				Data []sentPlay `json:"data"`
			}
			if err := json.NewDecoder(req.Body).Decode(&body); err != nil {
				t.Error(err)
			}
			*sent = append(*sent, body.Data...)
			if len(*sent) <= failures {
				return 500, `{}`
			}
			return 200, `{}`
		},
	})
}

func TestReportPlaySendsStartAndEnd(t *testing.T) {
	var sent []sentPlay
	started := time.Now().Add(-100 * time.Second)
	input := withToken(fmt.Sprintf(`"id":"7","startedAt":%d,"listenedMs":61500,"durationMs":200000,"album":"9"`, started.UnixMilli()))
	if _, code := text(t, recorder(t, &sent, 0), "report-play", input); code != "" {
		t.Fatalf("code %q", code)
	}
	if len(sent) != 2 || sent[0].Event != 1 || sent[1].Event != 0 {
		t.Fatalf("sent %+v", sent)
	}
	start, end := sent[0], sent[1]
	if start.IDs["subscription-adam-id"] != "7" || start.Container != 3 || start.Album["album-adam-id"] != "9" {
		t.Errorf("start %+v", start)
	}
	// 起播事件带距提交时的时长，结束事件刚发生
	if start.Age < 99_000 || start.Age > 160_000 || end.Age > 60_000 {
		t.Errorf("age %d, %d", start.Age, end.Age)
	}
	if end.Start != 0 || end.End != 61_000 || end.Reason != 5 {
		t.Errorf("end %+v", end)
	}
}

func TestReportPlayTellsNaturalEnd(t *testing.T) {
	var sent []sentPlay
	input := withToken(fmt.Sprintf(`"id":"7","startedAt":%d,"listenedMs":198000,"durationMs":200000`, time.Now().UnixMilli()))
	if _, code := text(t, recorder(t, &sent, 0), "report-play", input); code != "" {
		t.Fatalf("code %q", code)
	}
	if len(sent) != 2 || sent[1].End != 200_000 || sent[1].Reason != 7 || sent[1].Container != 0 {
		t.Errorf("sent %+v", sent)
	}
}

func TestReportPlayFailures(t *testing.T) {
	var sent []sentPlay
	valid := withToken(`"id":"7","startedAt":1,"listenedMs":61000,"durationMs":0`)
	if _, code := text(t, recorder(t, &sent, 1), "report-play", valid); code != codeUnavailable {
		t.Errorf("code %q", code)
	}
	sent = nil
	for _, fields := range []string{
		`"id":"i.7","startedAt":1,"listenedMs":1`, `"id":"7","startedAt":0,"listenedMs":1`, `"id":"7","startedAt":1,"listenedMs":0`,
	} {
		if _, code := text(t, recorder(t, &sent, 0), "report-play", withToken(fields)); code != codeInvalid {
			t.Errorf("%s: code %q", fields, code)
		}
	}
	if len(sent) != 0 {
		t.Errorf("sent %+v", sent)
	}
}
