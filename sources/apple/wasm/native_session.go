package main

import (
	"context"
	"errors"
	"strings"

	amcore "github.com/SyngUp/amcore-hiro-go"
)

type nativeAccountInput struct {
	Refresh bool `json:"refresh"`
}

type nativeAccountReply struct {
	State   string   `json:"state"`
	Profile *account `json:"profile,omitempty"`
}

type nativeLoginStartInput struct {
	Username string `json:"username"`
	Password string `json:"password"`
}

type nativeLogin2FAInput struct {
	LoginID string `json:"loginId"`
	Code    string `json:"code"`
}

type nativeLoginCancelInput struct {
	LoginID string `json:"loginId"`
}

type nativeLoginReply struct {
	Status  string   `json:"status"`
	LoginID string   `json:"loginId,omitempty"`
	Profile *account `json:"profile,omitempty"`
}

type nativeSlotRemoveInput struct {
	GUID string `json:"guid"`
}

type nativeSlotItem struct {
	GUID            string `json:"guid"`
	DeviceName      string `json:"deviceName"`
	ProductName     string `json:"productName"`
	RegisterDate    string `json:"registerDate"`
	Removable       bool   `json:"removable"`
	DaysRemaining   string `json:"daysRemaining"`
	IsCurrentDevice bool   `json:"isCurrentDevice"`
}

type nativeSlotsReply struct {
	Total          int              `json:"total"`
	Limit          int              `json:"limit"`
	RemovableCount int              `json:"removableCount"`
	LockedCount    int              `json:"lockedCount"`
	AtLimit        bool             `json:"atLimit"`
	Slots          []nativeSlotItem `json:"slots"`
}

func (c *catalog) ensureManager() (*amcore.Manager, error) {
	if c.nativeDir == "" {
		return nil, failure(codeUnsupported)
	}
	c.mgrMu.Lock()
	defer c.mgrMu.Unlock()
	if c.mgr != nil {
		return c.mgr, nil
	}
	mgr, err := amcore.Open(c.nativeDir, amcore.ManagerOptions{
		HTTPClient:         c.http,
		AMPClient:          c.api,
		StorageCodec:       c.storageCodec,
		OnPlaybackCacheHit: markManifestHit,
	})
	if err != nil {
		return nil, err
	}
	c.mgr = mgr
	return mgr, nil
}

func (c *catalog) hasNativeAccount() bool {
	if c.nativeDir == "" {
		return false
	}
	mgr, err := c.ensureManager()
	if err != nil {
		return false
	}
	for _, info := range mgr.Accounts() {
		if info.Ready && !info.Locked {
			return true
		}
	}
	return false
}

// nativeToken 从已登录的原生设备会话换取 Media-User-Token 与地区码
func (c *catalog) nativeToken(ctx context.Context, forceRefresh bool) (user, error) {
	mgr, err := c.ensureManager()
	if err != nil {
		return user{}, err
	}
	tok, err := mgr.MediaUserToken(ctx, "", forceRefresh)
	if err != nil {
		return user{}, err
	}
	storefront := strings.ToLower(strings.TrimSpace(tok.Region))
	if storefront == "" {
		info, err := c.api.AccountStorefrontInfo(ctx, tok.MusicToken)
		if err != nil {
			return user{}, err
		}
		storefront = info.ID
	}
	return user{token: tok.MusicToken, storefront: storefront}, nil
}

func (c *catalog) nativeProfile(ctx context.Context, mgr *amcore.Manager, info *amcore.AccountInfo) (*account, error) {
	who, err := c.nativeToken(ctx, false)
	if err != nil {
		if info != nil && strings.TrimSpace(info.Region) != "" &&
			!errors.Is(err, amcore.ErrSessionExpired) && !errors.Is(err, amcore.ErrUnauthorized) {
			return &account{Storefront: strings.ToLower(strings.TrimSpace(info.Region))}, nil
		}
		return nil, err
	}
	raw, err := c.profile(ctx, who, struct{}{})
	if err != nil {
		return nil, err
	}
	prof, _ := raw.(*account)
	if prof == nil {
		prof = &account{Storefront: who.storefront}
	}
	if prof.Subscribed == nil {
		if sub, subErr := mgr.SubscriptionStatus(ctx, ""); subErr == nil && sub.Active != nil {
			active := *sub.Active
			prof.Subscribed = &active
		}
	}
	return prof, nil
}

func (c *catalog) nativeAccount(ctx context.Context, in nativeAccountInput) (any, error) {
	mgr, err := c.ensureManager()
	if err != nil {
		return nil, err
	}
	accounts := mgr.Accounts()
	if len(accounts) == 0 {
		return nativeAccountReply{State: "signed-out"}, nil
	}
	primary := accounts[0]
	for _, item := range accounts {
		if item.Default {
			primary = item
			break
		}
	}
	if primary.Locked {
		return nil, failure(codeSettings)
	}
	if !primary.Ready {
		return nativeAccountReply{State: "expired"}, nil
	}
	if !in.Refresh {
		c.profileMu.Lock()
		cached := c.cachedProfile
		c.profileMu.Unlock()
		if cached != nil {
			return nativeAccountReply{State: "signed-in", Profile: cached}, nil
		}
	}
	prof, err := c.nativeProfile(ctx, mgr, &primary)
	if err != nil {
		if errors.Is(err, amcore.ErrSessionExpired) ||
			errors.Is(err, amcore.ErrUnauthorized) ||
			errors.Is(err, amcore.ErrReauthRequired) {
			c.setCachedProfile(nil)
			return nativeAccountReply{State: "expired"}, nil
		}
		return nil, err
	}
	c.setCachedProfile(prof)
	return nativeAccountReply{State: "signed-in", Profile: prof}, nil
}

func (c *catalog) setCachedProfile(prof *account) {
	c.profileMu.Lock()
	c.cachedProfile = prof
	c.profileMu.Unlock()
}

// isLoginTransportFailure 区分上游网络、SAP 或设备置备故障与真正的账号密码错误
func isLoginTransportFailure(err error) bool {
	if err == nil {
		return false
	}
	msg := strings.ToLower(err.Error())
	for _, needle := range []string{
		"load bag",
		"bag request",
		"gsa lookup",
		"provision",
		"sap",
		"store login request:",
		"unsupported",
		"upstream-unavailable",
		"http 5",
		"eof",
		"timeout",
		"deadline exceeded",
	} {
		if strings.Contains(msg, needle) {
			return true
		}
	}
	return false
}

// amcore 把商店拒绝登录的原因格式化成文字。只识别完整字段，忽略引号中的提示正文
func loginFailure(err error) (any, error) {
	message := strings.ToLower(err.Error())
	if _, fields, ok := strings.Cut(message, "store authentication rejected ("); ok {
		if end := strings.IndexAny(fields, `")`); end >= 0 {
			fields = fields[:end]
		}
		badLogin := false
		for field := range strings.SplitSeq(fields, ", ") {
			switch field {
			case "failure 3058", "errorcode 3058", "status 3058":
				return nil, failure(codeLicenseRefused)
			case "dialog terms":
				return nil, failure(codeTerms)
			case "failure -5000", "customer mzfinance.badlogin_message", "customer mzfinance.badlogin.configurator_message":
				badLogin = true
			}
		}
		if !badLogin {
			return nil, failure(codeUnavailable)
		}
		return nativeLoginReply{Status: "invalid-credentials"}, nil
	}
	switch {
	case strings.HasSuffix(message, amcore.ErrDeviceLimitReached.Error()):
		return nil, failure(codeLicenseRefused)
	case strings.Contains(message, "http 429"):
		return nil, failure(codeRateLimited)
	case isLoginTransportFailure(err):
		return nil, failure(codeUnavailable)
	case strings.Contains(message, "invalid apple id or password"):
		return nativeLoginReply{Status: "invalid-credentials"}, nil
	default:
		return nil, failure(codeUnreadable)
	}
}

// keepOnlyAccount 让刚登录的账号成为唯一账号，并丢弃按旧登录取的 MV 清单。
// 库的默认账号不随新登录切换，换账号后读资料与管理设备仍会用旧账号
func (c *catalog) keepOnlyAccount(mgr *amcore.Manager, current *amcore.AccountInfo) {
	if current == nil {
		return
	}
	for _, item := range mgr.Accounts() {
		if item.ID != current.ID {
			_ = mgr.RemoveAccount(item.ID)
		}
	}
	c.clearMVMasters()
}

func (c *catalog) nativeLoginStart(ctx context.Context, in nativeLoginStartInput) (any, error) {
	if strings.TrimSpace(in.Username) == "" || in.Password == "" {
		return nil, failure(codeInvalid)
	}
	mgr, err := c.ensureManager()
	if err != nil {
		return nil, err
	}
	res, err := mgr.StartLogin(ctx, in.Username, in.Password)
	if err != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		switch {
		case errors.Is(err, amcore.ErrDeviceLimitReached):
			return nil, failure(codeLicenseRefused)
		case errors.Is(err, amcore.ErrCredentialLocked), errors.Is(err, amcore.ErrCredentialCorrupt):
			return nil, failure(codeSettings)
		case errors.Is(err, amcore.ErrCredentialsUnusable):
			return nativeLoginReply{Status: "invalid-credentials"}, nil
		case errors.Is(err, amcore.ErrAuthenticationFailed):
			return loginFailure(err)
		default:
			return nil, err
		}
	}
	if res.Status == amcore.LoginStatusNeedsTwoStep {
		return nativeLoginReply{Status: "needs-2fa", LoginID: res.LoginID}, nil
	}
	c.keepOnlyAccount(mgr, res.Account)
	prof, err := c.nativeProfile(ctx, mgr, res.Account)
	if err != nil {
		region := ""
		if res.Account != nil {
			region = strings.ToLower(strings.TrimSpace(res.Account.Region))
		}
		if region == "" {
			region = "us"
		}
		prof = &account{Storefront: region}
	}
	c.setCachedProfile(prof)
	return nativeLoginReply{Status: "signed-in", Profile: prof}, nil
}

func (c *catalog) nativeLogin2FA(ctx context.Context, in nativeLogin2FAInput) (any, error) {
	if strings.TrimSpace(in.LoginID) == "" || strings.TrimSpace(in.Code) == "" {
		return nil, failure(codeInvalid)
	}
	mgr, err := c.ensureManager()
	if err != nil {
		return nil, err
	}
	res, err := mgr.SubmitTwoFactor(ctx, in.LoginID, in.Code)
	if err != nil {
		switch {
		case errors.Is(err, amcore.ErrInvalidTwoStepCode), errors.Is(err, amcore.ErrTwoFactorCodeRejected):
			return nativeLoginReply{Status: "invalid-2fa", LoginID: in.LoginID}, nil
		case errors.Is(err, amcore.ErrLoginSessionNotFound):
			return nativeLoginReply{Status: "session-expired"}, nil
		case errors.Is(err, amcore.ErrAuthenticationFailed):
			return loginFailure(err)
		case errors.Is(err, amcore.ErrDeviceLimitReached):
			return nil, failure(codeLicenseRefused)
		case errors.Is(err, amcore.ErrCredentialLocked), errors.Is(err, amcore.ErrCredentialCorrupt):
			return nil, failure(codeSettings)
		default:
			return nil, err
		}
	}
	c.keepOnlyAccount(mgr, res.Account)
	prof, err := c.nativeProfile(ctx, mgr, res.Account)
	if err != nil {
		region := ""
		if res.Account != nil {
			region = strings.ToLower(strings.TrimSpace(res.Account.Region))
		}
		if region == "" {
			region = "us"
		}
		prof = &account{Storefront: region}
	}
	c.setCachedProfile(prof)
	return nativeLoginReply{Status: "signed-in", Profile: prof}, nil
}

func (c *catalog) nativeLoginCancel(in nativeLoginCancelInput) (any, error) {
	mgr, err := c.ensureManager()
	if err != nil {
		return map[string]bool{"cancelled": false}, nil
	}
	return map[string]bool{"cancelled": mgr.CancelLogin(in.LoginID)}, nil
}

func (c *catalog) nativeLogout() (any, error) {
	c.setCachedProfile(nil)
	c.clearMVMasters()
	if c.nativeDir == "" {
		return nativeAccountReply{State: "signed-out"}, nil
	}
	mgr, err := c.ensureManager()
	if err != nil {
		return nativeAccountReply{State: "signed-out"}, nil
	}
	for _, item := range mgr.Accounts() {
		_ = mgr.RemoveAccount(item.ID)
	}
	c.mgrMu.Lock()
	if c.mgr != nil {
		_ = c.mgr.Close()
		c.mgr = nil
	}
	c.mgrMu.Unlock()
	return nativeAccountReply{State: "signed-out"}, nil
}

func (c *catalog) nativeDeviceSlots(ctx context.Context) (any, error) {
	mgr, err := c.ensureManager()
	if err != nil {
		return nil, err
	}
	list, err := mgr.ListDeviceSlots(ctx, "")
	if err != nil {
		return nil, err
	}
	items := make([]nativeSlotItem, 0, len(list.Slots))
	for _, slot := range list.Slots {
		items = append(items, nativeSlotItem{
			GUID:            slot.GUID,
			DeviceName:      slot.DeviceName,
			ProductName:     slot.ProductName,
			RegisterDate:    slot.RegisterDate,
			Removable:       slot.Removable,
			DaysRemaining:   slot.DaysRemaining,
			IsCurrentDevice: slot.IsCurrentDevice,
		})
	}
	return nativeSlotsReply{
		Total:          list.Total,
		Limit:          list.Limit,
		RemovableCount: list.RemovableCount,
		LockedCount:    list.LockedCount,
		AtLimit:        list.AtLimit,
		Slots:          items,
	}, nil
}

func (c *catalog) nativeRemoveDeviceSlot(ctx context.Context, in nativeSlotRemoveInput) (any, error) {
	if strings.TrimSpace(in.GUID) == "" {
		return nil, failure(codeInvalid)
	}
	mgr, err := c.ensureManager()
	if err != nil {
		return nil, err
	}
	if err := mgr.RemoveDeviceSlot(ctx, "", in.GUID); err != nil {
		return nil, err
	}
	return map[string]bool{"removed": true}, nil
}
