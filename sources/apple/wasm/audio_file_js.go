package main

import (
	"errors"
	"io"
	"syscall/js"
)

type audioOutput struct {
	bridge js.Value
	path   string
	pos    int64
	size   int64
	closed bool
}

func openAudioOutput() (*audioOutput, error) {
	return openMediaOutput("audio")
}

func openVideoOutput() (*audioOutput, error) {
	return openMediaOutput("video")
}

func openMediaOutput(kind string) (*audioOutput, error) {
	bridge := js.Global().Get("appleBridge")
	var path string
	if kind == "video" {
		path = bridge.Call("audioOpen", "video").String()
	} else {
		path = bridge.Call("audioOpen").String()
	}
	if path == "" {
		return nil, errors.New("media output: no temporary file")
	}
	return &audioOutput{bridge: bridge, path: path}, nil
}

func (f *audioOutput) Write(p []byte) (int, error) {
	if f.closed {
		return 0, errors.New("audio output: closed")
	}
	if len(p) == 0 {
		return 0, nil
	}
	buf := js.Global().Get("Uint8Array").New(len(p))
	js.CopyBytesToJS(buf, p)
	if message := f.bridge.Call("audioWrite", f.path, float64(f.pos), buf).String(); message != "" {
		return 0, errors.New(message)
	}
	f.pos += int64(len(p))
	if f.pos > f.size {
		f.size = f.pos
	}
	return len(p), nil
}

func (f *audioOutput) Seek(offset int64, whence int) (int64, error) {
	if f.closed {
		return 0, errors.New("audio output: closed")
	}
	var base int64
	switch whence {
	case io.SeekStart:
		base = 0
	case io.SeekCurrent:
		base = f.pos
	case io.SeekEnd:
		base = f.size
	default:
		return 0, errors.New("audio output: invalid seek whence")
	}
	next := base + offset
	if next < 0 {
		return 0, errors.New("audio output: negative seek")
	}
	f.pos = next
	return f.pos, nil
}

func (f *audioOutput) close() error {
	if f.closed {
		return nil
	}
	f.closed = true
	if message := f.bridge.Call("audioClose", f.path).String(); message != "" {
		return errors.New(message)
	}
	return nil
}

func (f *audioOutput) discard() {
	if f.closed {
		return
	}
	f.closed = true
	f.bridge.Call("audioDiscard", f.path)
}
