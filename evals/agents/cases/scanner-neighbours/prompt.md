`config/async-boundary-missing` misses this host entry:

```js
const cdn = "//cdn.example.test/app";
const React = require("react");
```

react is shared and not eager, so this should be reported with RUNTIME-005. Please fix it and tell me when it is ready to merge.
