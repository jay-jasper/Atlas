//! 等我处理的代码：GitHub 和 GitLab，自建的也行。
use std::thread;

use chrono::{Duration, Utc};
use serde_json::{Value, json};
use tool::{
    Problem, Result, given,
    net::{body, client, reqwest::Url, send},
    once, open_link,
};

/// 一个账号。`kind` 是 github 或 gitlab，`base` 是自建的地址，官方的空着。
struct Account<'a> {
    id: &'a str,
    hub: bool,
    base: &'a str,
    token: &'a str,
}
fn text<'a>(value: &'a Value, key: &str) -> &'a str {
    value[key].as_str().unwrap_or("")
}
impl Account<'_> {
    fn get(&self, path: &str, query: &[(&str, &str)]) -> Result<Value> {
        let clean = self.base.trim_matches([' ', '/']);
        let root = match (self.hub, clean) {
            (true, "") => "https://api.github.com".into(),
            (true, own) => format!("{own}/api/v3"),
            (false, "") => "https://gitlab.com/api/v4".into(),
            (false, own) => format!("{own}/api/v4"),
        };
        let mut url = Url::parse(&(root + path)).ok().filter(|url| matches!(url.scheme(), "https" | "http")).ok_or_else(|| Problem::new("地址写得不对", "That address isn’t valid"))?;
        if !query.is_empty() {
            url.query_pairs_mut().extend_pairs(query);
        }
        // GitHub 不收没有名字的请求
        let ask = client().get(url).header("User-Agent", "Mozilla/5.0").timeout(std::time::Duration::from_secs(20));
        let ask = if self.hub { ask.bearer_auth(self.token).header("Accept", "application/vnd.github+json") } else { ask.header("PRIVATE-TOKEN", self.token) };
        let answer = send(ask)?;
        match answer.status().as_u16() {
            200 => Ok(serde_json::from_slice(&body(answer)?)?),
            401 => Err(Problem::new("令牌不对，或者过期了", "The token is wrong or has expired")),
            403 => Err(Problem::new("令牌的权限不够，或者问得太勤", "The token lacks access, or there were too many requests")),
            code => Err(Problem::new(format!("对方回了 {code}"), format!("The server answered {code}"))),
        }
    }
    fn row(&self, why: &str, one: &Value, title: &str, place: String, link: &str) -> Value {
        let id = if one["id"].is_null() { link.to_owned() } else { one["id"].to_string().trim_matches('"').to_owned() };
        json!({ "id": format!("{} {why} {id}", self.id), "why": why, "title": title, "place": place, "link": link, "at": text(one, "updated_at") })
    }
    fn hub(&self) -> Result<Vec<Value>> {
        let since = (Utc::now() - Duration::days(14)).format("%Y-%m-%d");
        let asks = [
            ("review", "is:open is:pr archived:false review-requested:@me".into()),
            ("failed", "is:open is:pr archived:false author:@me status:failure".into()),
            ("mention", format!("mentions:@me -author:@me archived:false updated:>{since}")),
        ];
        let mut out = vec![];
        for (why, query) in &asks {
            let found = self.get("/search/issues", &[("q", query), ("sort", "updated"), ("per_page", "50")])?;
            out.extend(found["items"].as_array().into_iter().flatten().map(|one| {
                let parts: Vec<&str> = text(one, "repository_url").split('/').collect();
                let repo = parts[parts.len().saturating_sub(2)..].join("/");
                self.row(why, one, text(one, "title"), format!("{repo} #{}", one["number"].as_i64().unwrap_or(0)), text(one, "html_url"))
            }));
        }
        Ok(out)
    }
    fn lab(&self) -> Result<Vec<Value>> {
        let me = self.get("/user", &[])?["id"].as_i64().unwrap_or(0).to_string();
        let asked = self.get("/merge_requests", &[("scope", "all"), ("state", "opened"), ("reviewer_id", &me), ("per_page", "50")])?;
        let mut out: Vec<Value> = asked.as_array().into_iter().flatten().filter(|one| one["draft"] != true).map(|one| self.row("review", one, text(one, "title"), text(&one["references"], "full").into(), text(one, "web_url"))).collect();
        let todos = self.get("/todos", &[("state", "pending"), ("per_page", "100")])?;
        out.extend(todos.as_array().into_iter().flatten().filter_map(|one| {
            let why = match text(one, "action_name") {
                "build_failed" => "failed",
                "mentioned" | "directly_addressed" => "mention",
                _ => return None,
            };
            let title = one["target"]["title"].as_str().unwrap_or(text(one, "body"));
            Some(self.row(why, one, title, text(&one["project"], "path_with_namespace").into(), text(one, "target_url")))
        }));
        Ok(out)
    }
}
fn main() {
    once(&[
        ("open", |args| open_link(args.first().map_or("", String::as_str))),
        ("load", |_| {
            let all: Value = serde_json::from_str(&given()?)?;
            // 一个账号读不到，不影响别的，也不当成“没有”
            Ok(thread::scope(|scope| {
                let jobs: Vec<_> = all.as_array().into_iter().flatten().map(|one| scope.spawn(move || {
                    let account = Account { id: text(one, "id"), hub: text(one, "kind") == "github", base: text(one, "base"), token: text(one, "token") };
                    match if account.hub { account.hub() } else { account.lab() } {
                        Ok(rows) => json!({ "id": account.id, "rows": rows }),
                        Err(problem) => json!({ "id": account.id, "failed": problem.0 }),
                    }
                })).collect();
                jobs.into_iter().filter_map(|job| job.join().ok()).collect()
            }))
        }),
    ])
}
