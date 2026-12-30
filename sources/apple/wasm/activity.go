package main

import (
	"context"
	"time"

	"github.com/SyngUp/amcore-hiro-go/activity"
)

// 播放记录接口的域名与路径，upstreamGuard 只放行这一个
const (
	activityHost = "universal-activity-service.itunes.apple.com"
	activityPath = "/play"
)

// 收听到离结尾不超过这么久时，按自然播完上报
const naturalEndSlack = 3 * time.Second

type playInput struct {
	ID string `json:"id"`
	// 起播的时刻，Unix 毫秒
	StartedAt int64 `json:"startedAt"`
	// 实际收听的与整首的毫秒数，整首的时长未知时为 0
	ListenedMs int64 `json:"listenedMs"`
	DurationMs int64 `json:"durationMs"`
	// 起播的专辑或歌单，都没有时省略
	Album    string `json:"album"`
	Playlist string `json:"playlist"`
}

// reportPlay 把一次结束了的播放计入账号的最近播放。起止两个事件一起提交，
// 事件只带距提交时的毫秒数，所以提交前要把时钟从起播拨到现在
func (c *catalog) reportPlay(ctx context.Context, who user, in playInput) (any, error) {
	listened, duration := time.Duration(in.ListenedMs)*time.Millisecond, time.Duration(in.DurationMs)*time.Millisecond
	if !numericID(in.ID) || in.StartedAt <= 0 || listened <= 0 {
		return nil, failure(codeInvalid)
	}
	token, err := c.api.DeveloperToken(ctx)
	if err != nil {
		return nil, err
	}
	clock := time.UnixMilli(in.StartedAt)
	queued := make(chan struct{})
	reporter := activity.NewWithContext(ctx, activity.Config{
		HTTPClient: c.http,
		Now:        func() time.Time { return clock },
		// 上游库收到第一个事件就开始提交，提交前先取令牌：在这里等到两个事件都已入队
		DeveloperToken: func(context.Context) (string, error) { <-queued; return token, nil },
		MediaUserToken: func(context.Context) (string, error) { return who.token, nil },
		Storefront:     func(context.Context) (string, error) { return who.storefront, nil },
		OnError:        func(failed error) { err = failed },
	})
	reporter.Start(activity.Song{ID: in.ID, Duration: duration, Container: containerOf(in)}, 0, false)
	clock = time.Now()
	reason := activity.EndChangedItem
	if duration > 0 && listened+naturalEndSlack >= duration {
		reason = activity.EndNaturalEnd
	}
	reporter.End(in.ID, listened, reason, duration)
	close(queued)
	// ctx 到期时上游库自己停止提交，这里的时限只作兜底
	reporter.Flush(time.Minute)
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	return nil, err
}

func containerOf(in playInput) activity.Container {
	switch {
	case in.Album != "":
		return activity.AlbumContainer(in.Album)
	case in.Playlist != "":
		return activity.PlaylistContainer(in.Playlist, "", "")
	}
	return activity.Container{}
}
