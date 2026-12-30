package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"sync"
	"syscall/js"
	"time"

	amcore "github.com/SyngUp/amcore-hiro-go"
)

// 一次操作的总时限；登录含首启设备置备，ALAC Hi-Res 整轨解密需要更久
const (
	operationTimeout = 30 * time.Second
	loginTimeout     = 60 * time.Second
	audioTimeout     = 180 * time.Second
	downloadTimeout  = 2 * time.Hour
)

// main 与装载它的 Worker 经 globalThis.appleBridge 交换数据：
//   - savedToken：上次运行存下的开发者令牌，没有时为空串
//   - nativeDir：原生设备会话沙盒路径（通常为 "/native"），空串表示停用
//   - vaultSeal(purpose, bytes) / vaultOpen(purpose, bytes)：经 DPAPI + AES-GCM 加解密凭据文件
//   - ready(run, cancel)：程序就绪。run(id, 操作, 输入 JSON) 开始一次操作，cancel(id) 取消它
//   - reply(id, 错误码, 结果 JSON)：一次操作结束，成功时错误码为空串
//   - downloadProgress(id)：整轨下载又交出了一片，延长这项请求的答复等待时间
//   - saveToken(令牌)：取得了新的开发者令牌
//   - fetch(地址, 方法, 请求头, 正文, 完成)：发一次请求，答中止函数。没有正文时为 null；
//     完成(状态码, 响应头, 正文)，没有取到时不带参数
func main() {
	bridge := js.Global().Get("appleBridge")
	token := bridge.Get("savedToken").String()
	nativeDir := ""
	if val := bridge.Get("nativeDir"); val.Type() == js.TypeString {
		nativeDir = val.String()
	}
	var codec amcore.StorageCodec
	if nativeDir != "" && bridge.Get("vaultSeal").Type() == js.TypeFunction {
		codec = bridgeCodec{bridge}
	}
	service := newCatalogWithNative(bridgeTransport{bridge}, token, nativeDir, codec)
	var mu sync.Mutex
	running := map[int]context.CancelFunc{}

	run := js.FuncOf(func(_ js.Value, args []js.Value) any {
		id, operation, input := args[0].Int(), args[1].String(), args[2].String()
		timeout := operationTimeout
		switch operation {
		case "audio", "mv-audio", "mv-video":
			timeout = audioTimeout
		case "native-login-start", "native-login-2fa":
			timeout = loginTimeout
		}
		// 整轨下载与下载请求共用两小时总时限。每写完一片通知 Worker 延长答复等待时间
		var audio audioInput
		download := operation == "audio" && json.Unmarshal([]byte(input), &audio) == nil && audio.Download
		if download {
			timeout = downloadTimeout
		}
		ctx, cancel := context.WithTimeout(context.Background(), timeout)
		if download {
			ctx = context.WithValue(ctx, audioProgressKey{}, func() { bridge.Call("downloadProgress", id) })
		}
		mu.Lock()
		running[id] = cancel
		mu.Unlock()
		go func() {
			value, err := service.run(ctx, operation, input)
			mu.Lock()
			delete(running, id)
			// 操作失败时也存：取令牌占去大部分时间，下次不必重来
			if current, ok := service.api.CachedDeveloperToken(); ok && current != token {
				token = current
				bridge.Call("saveToken", token)
			}
			mu.Unlock()
			cancel()
			if err != nil {
				bridge.Call("reply", id, failureCode(err), "")
				return
			}
			text, err := json.Marshal(value)
			if err != nil {
				bridge.Call("reply", id, codeUnreadable, "")
				return
			}
			bridge.Call("reply", id, "", string(text))
		}()
		return nil
	})
	cancel := js.FuncOf(func(_ js.Value, args []js.Value) any {
		mu.Lock()
		defer mu.Unlock()
		if stop := running[args[0].Int()]; stop != nil {
			stop()
		}
		return nil
	})
	bridge.Call("ready", run, cancel)
	select {}
}

type bridgeCodec struct{ bridge js.Value }

func (c bridgeCodec) Seal(purpose string, plaintext []byte) ([]byte, error) {
	in := js.Global().Get("Uint8Array").New(len(plaintext))
	js.CopyBytesToJS(in, plaintext)
	res := c.bridge.Call("vaultSeal", purpose, in)
	if msg := res.Get("error"); msg.Type() == js.TypeString && msg.String() != "" {
		return nil, errors.New(msg.String())
	}
	data := res.Get("data")
	out := make([]byte, data.Get("byteLength").Int())
	js.CopyBytesToGo(out, data)
	return out, nil
}

func (c bridgeCodec) Open(purpose string, raw []byte) ([]byte, error) {
	in := js.Global().Get("Uint8Array").New(len(raw))
	js.CopyBytesToJS(in, raw)
	res := c.bridge.Call("vaultOpen", purpose, in)
	if kind := res.Get("kind"); kind.Type() == js.TypeString {
		if kind.String() == "locked" {
			return nil, amcore.ErrCredentialLocked
		}
		return nil, amcore.ErrCredentialCorrupt
	}
	data := res.Get("data")
	out := make([]byte, data.Get("byteLength").Int())
	js.CopyBytesToGo(out, data)
	return out, nil
}

// bridgeTransport 把请求交给 Worker 的 fetch。标准库的 js 传输层在 Node 里停用，要由这里转交
type bridgeTransport struct{ bridge js.Value }

func (t bridgeTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	ctx := req.Context()
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	headers := []any{}
	for key, values := range req.Header {
		for _, value := range values {
			headers = append(headers, []any{key, value})
		}
	}
	payload := js.Null()
	if req.Body != nil {
		if req.Method == http.MethodGet || req.Method == http.MethodHead {
			req.Body.Close()
		} else {
			raw, err := io.ReadAll(req.Body)
			req.Body.Close()
			if err != nil {
				return nil, err
			}
			if len(raw) > 0 {
				payload = js.Global().Get("Uint8Array").New(len(raw))
				js.CopyBytesToJS(payload, raw)
			}
		}
	}
	answered := make(chan *http.Response, 1)
	done := js.FuncOf(func(_ js.Value, args []js.Value) any {
		if len(args) != 3 {
			answered <- nil
			return nil
		}
		body := make([]byte, args[2].Get("byteLength").Int())
		js.CopyBytesToGo(body, args[2])
		header := http.Header{}
		for i := range args[1].Length() {
			header.Add(args[1].Index(i).Index(0).String(), args[1].Index(i).Index(1).String())
		}
		status := args[0].Int()
		answered <- &http.Response{
			Request:       req,
			StatusCode:    status,
			Status:        http.StatusText(status),
			Header:        header,
			ContentLength: int64(len(body)),
			Body:          &bufferedResponse{bytes.NewBuffer(body)},
		}
		return nil
	})
	defer done.Release()
	abort := t.bridge.Call("fetch", req.URL.String(), req.Method, headers, payload, done)
	stop := context.AfterFunc(ctx, func() { abort.Invoke() })
	defer stop()
	// 中止后也等到 done 被调用，函数才能释放
	resp := <-answered
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if resp == nil {
		return nil, failure(codeUnavailable)
	}
	return resp, nil
}
