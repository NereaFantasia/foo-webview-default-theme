package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/url"
	"strings"

	"github.com/SyngUp/amcore-hiro-go/ampapi"
)

// 注销、换新令牌、网页播放与许可接口的地址；upstreamGuard 只放行这四个操作
const (
	accountHost = "play.itunes.apple.com"
	revokePath  = "/WebObjects/MZPlay.woa/wa/webPlayerLogout"
	renewPath   = "/WebObjects/MZPlay.woa/wa/renewMusicToken"
)

// user 是一次操作所用的登录。用户令牌由 Node 一侧保管，随每次操作传入，这里不留存
type user struct {
	token      string
	storefront string
}

type loginInput struct {
	// 打开登录窗的页面的来源
	Origin string `json:"origin"`
}

type account struct {
	Storefront string `json:"storefront"`
	// 没有公开个人资料或没有取到时为 null
	Name   *string `json:"name"`
	Avatar *image  `json:"avatar"`
	// 有没有生效的订阅，没有取到时为 null
	Subscribed *bool `json:"subscribed"`
}

// loginURL 答 Apple 登录页的地址。用户登录并确认后，登录页用 postMessage 把用户令牌交给打开它的页面
func (c *catalog) loginURL(ctx context.Context, in loginInput) (any, error) {
	token, err := c.api.DeveloperToken(ctx)
	if err != nil {
		return nil, err
	}
	app, err := json.Marshal(map[string]string{"thirdPartyName": "foobar2000", "thirdPartyToken": token})
	if err != nil {
		return nil, err
	}
	query := url.Values{"a": {base64.StdEncoding.EncodeToString(app)}, "referrer": {in.Origin}}
	return "https://authorize.music.apple.com/woa?" + query.Encode(), nil
}

// private 执行一项要登录的操作。未显式传入 token 时从原生设备会话取得并按需刷新用户令牌；
// Apple 对失效的登录和不对这个账号开放的内容都答 401 或 403，遇到时再读一次账号地区分辨：
// 仍被拒绝答 authentication，能读到答 membership-required
func private[T any](ctx context.Context, c *catalog, input string, use func(context.Context, user, T) (any, error)) (any, error) {
	return decoded(input, func(in struct {
		Token string `json:"token"`
	}) (any, error) {
		fromNative := false
		var who user
		if in.Token != "" {
			info, err := c.api.AccountStorefrontInfo(ctx, in.Token)
			if ampapi.IsUserTokenRejected(err) {
				return nil, failure(codeAuthentication)
			}
			if err != nil {
				return nil, err
			}
			who = user{token: in.Token, storefront: info.ID}
		} else if c.nativeDir != "" {
			var err error
			who, err = c.nativeToken(ctx, false)
			if err != nil {
				return nil, err
			}
			fromNative = true
		} else {
			return nil, failure(codeAuthentication)
		}

		out, err := decoded(input, func(value T) (any, error) { return use(ctx, who, value) })
		if !ampapi.IsUserTokenRejected(err) {
			return out, err
		}
		if fromNative {
			// 原生会话下遇到 401/403 先强制换取一次新 Media-User-Token 再重试
			if refreshed, rErr := c.nativeToken(ctx, true); rErr == nil && refreshed.token != who.token {
				who = refreshed
				out, err = decoded(input, func(value T) (any, error) { return use(ctx, who, value) })
				if !ampapi.IsUserTokenRejected(err) {
					return out, err
				}
			}
		}
		// AccountStorefrontInfo 会答缓存，这里直接读
		var ignored json.RawMessage
		err = c.api.DoJSON(ctx, ampapi.RequestOptions{PathOrURL: "/v1/me/storefront", MediaUserToken: who.token}, &ignored)
		if ampapi.IsUserTokenRejected(err) {
			return nil, failure(codeAuthentication)
		}
		if err != nil {
			return nil, err
		}
		return nil, failure(codeMembership)
	})
}

// profile 读账号摘要。能读到地区就说明登录有效，其余各项取不到时留空
func (c *catalog) profile(ctx context.Context, who user, _ struct{}) (any, error) {
	out := &account{Storefront: who.storefront}
	read := func(path string, query url.Values) (*ampapi.Document, *ampapi.Attributes) {
		var doc ampapi.Document
		err := c.api.DoJSON(ctx, ampapi.RequestOptions{PathOrURL: path, Query: query, MediaUserToken: who.token}, &doc)
		if err != nil || len(doc.Data) == 0 {
			return &doc, &ampapi.Attributes{}
		}
		return &doc, doc.Resolve(doc.Data[0]).Attrs()
	}
	doc, about := read("/v1/me/account", url.Values{"meta": {"subscription"}})
	if doc.Meta != nil && doc.Meta.Subscription != nil {
		out.Subscribed = &doc.Meta.Subscription.Active
	}
	out.Avatar = imageOf(about.AvatarArtwork)
	_, social := read("/v1/me/social-profile", nil)
	if name := strings.TrimSpace(social.Name); name != "" {
		out.Name = &name
	}
	if picture := imageOf(social.Artwork); picture != nil {
		out.Avatar = picture
	}
	return out, ctx.Err()
}

// renew 用现有的令牌换一枚新的，令牌已被注销时答 authentication
func (c *catalog) renew(ctx context.Context, token string) (any, error) {
	var out struct {
		Token string `json:"music-token"`
	}
	if err := c.postAccount(ctx, renewPath, token, &out); err != nil {
		return nil, err
	}
	if out.Token == "" {
		return nil, failure(codeUnreadable)
	}
	return out.Token, nil
}

// revoke 请 Apple 注销这枚令牌
func (c *catalog) revoke(ctx context.Context, token string) (any, error) {
	return nil, c.postAccount(ctx, revokePath, token, nil)
}

func (c *catalog) postAccount(ctx context.Context, path, token string, out any) error {
	err := c.api.DoJSON(ctx, ampapi.RequestOptions{
		Method: http.MethodPost, PathOrURL: "https://" + accountHost + path,
		MediaUserToken: token, UserTokenHeader: "X-Apple-Music-User-Token",
		// 上游库在没有正文时不带这一项，Apple 会拒绝
		Headers: http.Header{"Content-Type": {"application/json"}},
	}, out)
	if ampapi.IsUserTokenRejected(err) {
		return failure(codeAuthentication)
	}
	return err
}
