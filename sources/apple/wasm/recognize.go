package main

import (
	"context"
	"encoding/binary"
	"math"

	"github.com/SyngUp/amcore-hiro-go/recognize"
)

type recognizeInput struct {
	// 16 kHz、单声道、16 位小端 PCM，3 到 12 秒
	PCM []byte `json:"pcm"`
}

type recognized struct {
	Title  string `json:"title"`
	Artist string `json:"artist"`
	Album  string `json:"album,omitempty"`
	ISRC   string `json:"isrc,omitempty"`
	// Apple 曲目 ID
	AppleID string `json:"appleId,omitempty"`
	Cover   string `json:"cover,omitempty"`
	// 片段在这首歌里的起点。副歌等重复的段落可能对到另一处
	OffsetMS int `json:"offsetMs"`
}

// recognize 在本机算出指纹，只把指纹发给 Shazam。没有认出时答 null
func (c *catalog) recognize(ctx context.Context, in recognizeInput) (*recognized, error) {
	samples := make([]int16, len(in.PCM)/2)
	for i := range samples {
		samples[i] = int16(binary.LittleEndian.Uint16(in.PCM[2*i:]))
	}
	const rate = recognize.TargetSampleRate
	if len(samples) < recognize.MinClipSeconds*rate || len(samples) > recognize.WindowSeconds*rate {
		return nil, failure(codeInvalid)
	}
	signature := recognize.Generate(samples)
	if signature.PeakCount() == 0 {
		// 静音没有特征可查
		return nil, nil
	}
	match, err := c.shazam.RecognizeSignature(ctx, signature)
	if err != nil || !match.Matched {
		return nil, err
	}
	return &recognized{
		Title: match.Title, Artist: match.Artist, Album: match.Album, ISRC: match.ISRC,
		AppleID: match.AppleMusicID, Cover: match.CoverURL,
		OffsetMS: int(math.Round(match.OffsetSec * 1000)),
	}, nil
}
