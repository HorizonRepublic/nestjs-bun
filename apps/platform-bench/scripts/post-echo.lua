wrk.method = "POST"
wrk.body = '{"name":"bench","tags":["a","b","c"],"n":42,"nested":{"ok":true}}'
wrk.headers["Content-Type"] = "application/json"
