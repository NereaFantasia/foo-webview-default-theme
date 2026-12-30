package main

import (
	"net/http"
	"testing"
)

func TestBrowseKeepsBannersAndGroupsInOrder(t *testing.T) {
	service := newCatalog(newApple(map[string]func(*http.Request) (int, string){
		"/v1/editorial/cn/groupings": func(req *http.Request) (int, string) {
			if query := req.URL.Query(); query.Get("name") != "music" || query.Get("extend") != "editorialArtwork" {
				t.Errorf("query = %v", query)
			}
			return 200, `{"data":[{"id":"1","type":"groupings"}],"resources":{
				"groupings":{"1":{"id":"1","type":"groupings","relationships":{"tabs":{"data":[{"id":"2","type":"editorial-elements"}]}}}},
				"editorial-elements":{
					"2":{"id":"2","type":"editorial-elements","attributes":{"editorialElementKind":"382"},"relationships":{"children":{"data":[
						{"id":"3","type":"editorial-elements"},{"id":"6","type":"editorial-elements"},{"id":"7","type":"editorial-elements"},{"id":"8","type":"editorial-elements"}]}}},
					"3":{"id":"3","type":"editorial-elements","attributes":{"editorialElementKind":"316"},"relationships":{"children":{"data":[
						{"id":"4","type":"editorial-elements"},{"id":"5","type":"editorial-elements"}]}}},
					"4":{"id":"4","type":"editorial-elements","attributes":{"editorialElementKind":"317","designBadge":"歌单已更新"},"relationships":{"contents":{"data":[{"id":"pl.a","type":"playlists"}]}}},
					"5":{"id":"5","type":"editorial-elements","attributes":{"editorialElementKind":"320","designBadge":"推荐系列","link":{"url":"https://music.apple.com/x"}}},
					"6":{"id":"6","type":"editorial-elements","attributes":{"editorialElementKind":"327","name":"新歌精选","resourceTypes":["songs"]},"relationships":{"contents":{"data":[{"id":"1","type":"songs"}]}}},
					"7":{"id":"7","type":"editorial-elements","attributes":{"editorialElementKind":"326","name":"最新电台节目","resourceTypes":["stations"]},"relationships":{"contents":{"data":[]}}},
					"8":{"id":"8","type":"editorial-elements","attributes":{"editorialElementKind":"391","name":"探索更多"}}},
				"playlists":{"pl.a":{"id":"pl.a","type":"playlists","attributes":{"name":"A-List","editorialArtwork":{
					"superHeroWide":{"url":"https://is1-ssl.mzstatic.com/image/thumb/w.png/{w}x{h}sr.jpg","width":4320,"height":1800},
					"subscriptionHero":{"url":"https://is1-ssl.mzstatic.com/image/thumb/h.png/{w}x{h}sr.jpg","width":4320,"height":1080}}}}},
				"songs":{"1":{"id":"1","type":"songs","attributes":{"name":"燕尾蝶"}}}}}`
		},
	}), "")
	got, err := service.run(t.Context(), "browse", `{"storefront":"cn"}`)
	page, _ := got.(*browsePage)
	if err != nil || page == nil {
		t.Fatalf("browse = %+v, %v", got, err)
	}
	if len(page.Banners) != 1 || page.Banners[0].Label != "歌单已更新" || page.Banners[0].Item.ID != "pl.a" ||
		page.Banners[0].Image.URL != "https://is1-ssl.mzstatic.com/image/thumb/h.png/{w}x{h}{c}.{f}" || page.Banners[0].Image.Crop != "sr" {
		t.Errorf("banners = %+v", page.Banners)
	}
	if len(page.Groups) != 1 || page.Groups[0].Title != "新歌精选" || page.Groups[0].Kinds[0] != "songs" || page.Groups[0].Items[0].ID != "1" {
		t.Errorf("groups = %+v", page.Groups)
	}
}

func TestCategoriesListOnlyOnesWithTheirOwnPage(t *testing.T) {
	service := newCatalog(newApple(map[string]func(*http.Request) (int, string){
		"/v1/recommendations/cn": func(req *http.Request) (int, string) {
			if query := req.URL.Query(); query.Get("name") != "search-landing" || query.Get("extend") != "editorialArtwork" {
				t.Errorf("query = %v", query)
			}
			return 200, `{"data":[{"id":"a","type":"personal-recommendation"},{"id":"b","type":"personal-recommendation"}],"resources":{
				"personal-recommendation":{
					"a":{"id":"a","type":"personal-recommendation","relationships":{"contents":{"data":[{"id":"1","type":"apple-curators"}]}}},
					"b":{"id":"b","type":"personal-recommendation","relationships":{"contents":{"data":[{"id":"9","type":"editorial-items"},{"id":"2","type":"apple-curators"}]}}}},
				"editorial-items":{"9":{"id":"9","type":"editorial-items","attributes":{}}},
				"apple-curators":{
					"1":{"id":"1","type":"apple-curators","attributes":{"name":"Apple Music DJ 混音精选","shortName":"DJ 混音精选"}},
					"2":{"id":"2","type":"apple-curators","attributes":{"name":"Apple Music 国语流行","shortName":"国语流行","editorialArtwork":{
						"subscriptionCover":{"url":"https://is1-ssl.mzstatic.com/image/thumb/c.png/{w}x{h}sr.jpg","width":4320,"height":1080}}}}}}}`
		},
	}), "")
	got, err := service.run(t.Context(), "categories", `{"storefront":"cn"}`)
	list, _ := got.([]category)
	if err != nil || len(list) != 2 {
		t.Fatalf("categories = %+v, %v", got, err)
	}
	if list[0].Name != "DJ 混音精选" || list[0].Image != nil || list[1].ID != "2" || list[1].Image == nil || list[1].Image.Crop != "sr" {
		t.Errorf("categories = %+v", list)
	}
}

func TestCategoryReadsItsGrouping(t *testing.T) {
	service := newCatalog(newApple(map[string]func(*http.Request) (int, string){
		"/v1/catalog/cn/apple-curators/2": func(req *http.Request) (int, string) {
			if query := req.URL.Query(); query.Get("include") != "grouping" || query.Get("tabs") != "subscriber" {
				t.Errorf("query = %v", query)
			}
			return 200, `{"data":[{"id":"2","type":"apple-curators"}],"resources":{
				"apple-curators":{"2":{"id":"2","type":"apple-curators","relationships":{"grouping":{"data":[{"id":"g","type":"groupings"}]}}}},
				"groupings":{"g":{"id":"g","type":"groupings","relationships":{"tabs":{"data":[{"id":"t","type":"editorial-elements"}]}}}},
				"editorial-elements":{
					"t":{"id":"t","type":"editorial-elements","relationships":{"children":{"data":[{"id":"s","type":"editorial-elements"}]}}},
					"s":{"id":"s","type":"editorial-elements","attributes":{"editorialElementKind":"326","name":"歌单"},"relationships":{"contents":{"data":[{"id":"pl.a","type":"playlists"}]}}}},
				"playlists":{"pl.a":{"id":"pl.a","type":"playlists","attributes":{"name":"A-List"}}}}}`
		},
		"/v1/catalog/cn/apple-curators/3": func(*http.Request) (int, string) {
			return 200, `{"data":[{"id":"3","type":"apple-curators"}],"resources":{"apple-curators":{"3":{"id":"3","type":"apple-curators"}}}}`
		},
	}), "")
	got, err := service.run(t.Context(), "category", `{"storefront":"cn","id":"2"}`)
	page, _ := got.(*browsePage)
	if err != nil || page == nil || len(page.Groups) != 1 || page.Groups[0].Title != "歌单" || page.Groups[0].Items[0].ID != "pl.a" {
		t.Fatalf("category = %+v, %v", got, err)
	}
	if _, err := service.run(t.Context(), "category", `{"storefront":"cn","id":"3"}`); failureCode(err) != codeNotFound {
		t.Errorf("没有页面的类别 = %v", err)
	}
}
