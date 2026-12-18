// Preserve the existing AI-only policy and add the Sites hosting domain.
function FindProxyForURL(url, host) {
  var serviceDomains = [
    "chatgpt.com", "openai.com", "oaistatic.com", "oaiusercontent.com",
    "anthropic.com", "claude.ai", "claude.com", "chatgpt.site"
  ];
  host = host.toLowerCase().replace(/\.$/, "");
  for (var i = 0; i < serviceDomains.length; i++) {
    var domain = serviceDomains[i];
    if (host === domain || host.slice(-domain.length - 1) === "." + domain) {
      return "PROXY 127.0.0.1:58591";
    }
  }
  return "DIRECT";
}
