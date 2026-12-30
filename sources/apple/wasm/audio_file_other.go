//go:build !js

package main

import "errors"

type audioOutput struct {
	path string
}

func openAudioOutput() (*audioOutput, error) {
	return nil, errors.New("audio output requires the web worker")
}

func openVideoOutput() (*audioOutput, error) {
	return nil, errors.New("video output requires the web worker")
}

func (f *audioOutput) Write([]byte) (int, error) {
	return 0, errors.New("audio output requires the web worker")
}

func (f *audioOutput) Seek(int64, int) (int64, error) {
	return 0, errors.New("audio output requires the web worker")
}

func (f *audioOutput) close() error {
	return nil
}

func (f *audioOutput) discard() {}
