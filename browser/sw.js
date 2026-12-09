// Nebula Proxy service worker.
// Browsers only run a service worker from a file on the site itself, so this
// is the one file needed besides index.html. Scramjet comes from jsDelivr.
const SCRAMJET = "https://cdn.jsdelivr.net/npm/@mercuryworkshop/scramjet@1.1.0/dist/";
const SCRAMJET_WASM = SCRAMJET + "scramjet.wasm.wasm";

importScripts(SCRAMJET + "scramjet.all.js");

const { ScramjetServiceWorker } = $scramjetLoadWorker();
const scramjet = new ScramjetServiceWorker();

// Scramjet sends each cookie a site sets to the proxied page and waits for the
// page to confirm before handing over the file. Browsers hold those messages
// until the page has finished parsing, which can't happen until its style
// sheets and scripts arrive, so pages like Wikipedia stalled for minutes. The
// cookie is still saved here and reaches the page once it's ready; just don't
// wait more than a moment for the reply.
const dispatchAndWait = ScramjetServiceWorker.prototype.dispatch;
ScramjetServiceWorker.prototype.dispatch = function (client, message) {
	return Promise.race([
		dispatchAndWait.call(this, client, message),
		new Promise((resolve) => setTimeout(resolve, 300)),
	]);
};

// Proxied pages load Scramjet's rewriter (WebAssembly) with a <script> tag.
// Scramjet only turns that into JavaScript when the file is on this site,
// so do the same here for the copy on jsDelivr.
let wasmScript;
async function wasmAsScript() {
	if (!wasmScript) {
		const bytes = new Uint8Array(await (await fetch(SCRAMJET_WASM)).arrayBuffer());
		let binary = "";
		for (let i = 0; i < bytes.length; i += 0x8000) {
			binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
		}
		wasmScript =
			"if ('document' in self && document.currentScript) { document.currentScript.remove(); }\n" +
			"self.WASM = '" + btoa(binary) + "';";
	}
	return new Response(wasmScript, { headers: { "content-type": "text/javascript" } });
}

async function handleRequest(event) {
	if (event.request.url === SCRAMJET_WASM && event.request.destination === "script") {
		return wasmAsScript();
	}
	await scramjet.loadConfig();
	if (scramjet.route(event)) {
		return scramjet.fetch(event);
	}
	// The site's own files: always check the server for a newer version
	// (GitHub Pages otherwise lets browsers reuse old copies for 10 minutes).
	if (new URL(event.request.url).origin === self.location.origin) {
		return fetch(event.request, { cache: "no-cache" });
	}
	return fetch(event.request);
}

// Use a new version of this worker as soon as it's downloaded.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
	event.respondWith(handleRequest(event));
});
