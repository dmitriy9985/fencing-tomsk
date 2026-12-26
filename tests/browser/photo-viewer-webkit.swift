import Foundation
import AppKit
import WebKit

// Desktop system WebKit, synthetic touch events. This is not a physical iOS test.
let root = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
func read(_ path: String) throws -> String { try String(contentsOf: root.appendingPathComponent(path), encoding: .utf8) }
let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
final class Runner: NSObject, WKNavigationDelegate {
    var web: WKWebView?
    var pending = ["gallery", "news"]
    var failed = false
    func next() {
        guard !pending.isEmpty else { exit(failed ? 1 : 0) }
        let section = pending.removeFirst()
        do {
            let template = try read(section + "/index.html")
            let dialog = template.range(of: "<dialog id=\"gallery-viewer\"")!.lowerBound
            let end = template.range(of: "</dialog>", range: dialog..<template.endIndex)!.upperBound
            let source = try read("js/gallery-viewer.js")
            let css = try read("styles.css") + "\n" + read("js/gallery-viewer-zoom.css")
            let data = "data:image/svg+xml;base64," + Data("<svg xmlns='http://www.w3.org/2000/svg' width='1000' height='800'><rect width='1000' height='800' fill='red'/></svg>".utf8).base64EncodedString()
            let cls = section == "gallery" ? "gallery-grid" : "news-detail-article"
            let attrs = section == "gallery" ? "class='gallery-photo-frame'" : "data-photo-view"
            let anchors = (1...3).map{ "<figure><a \(attrs) href='\(data)'><img src='\(data)' alt='Фото \($0)'></a><figcaption>Подпись</figcaption></figure>" }.joined()
            let w = WKWebView(frame: NSRect(x:0,y:0,width:390,height:850))
            self.web = w
            w.navigationDelegate = self
            w.loadHTMLString("<meta name='viewport' content='width=device-width, initial-scale=1'><style>\(css)</style><main><div class='\(cls)'>\(anchors)</div></main>\(template[dialog..<end])<script>\(source)</script>", baseURL: nil)
        } catch { print(error); exit(1) }
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        let js = """
        (async () => {
          const check=(v,m)=>{if(!v)throw Error(m)};
          const stage=document.querySelector('.gallery-viewer-stage'),image=document.querySelector('#gallery-viewer-image'),counter=document.querySelector('#gallery-viewer-position');
          document.querySelector('main a').click(); await image.decode();
          const r=stage.getBoundingClientRect(), cx=r.x+r.width/2,cy=r.y+r.height/2;
          const t=(dx,dy,id)=>({identifier:id,clientX:cx+dx,clientY:cy+dy});
          const dispatch=(type,touches,changedTouches=touches)=>{const e=new Event(type,{bubbles:true,cancelable:true});Object.defineProperties(e,{touches:{value:touches},changedTouches:{value:changedTouches}});stage.dispatchEvent(e);};
          const single=(dx,dy)=>{dispatch('touchstart',[t(0,0,1)]);if(dx||dy)dispatch('touchmove',[t(dx,dy,1)]);dispatch('touchend',[],[t(dx,dy,1)]);};
          const state=()=>{const m=new DOMMatrix(getComputedStyle(image).transform);return [m.a,m.e,m.f]};
          single(-65,0);check(counter.textContent==='2 / 3','swipe');
          dispatch('touchstart',[t(-25,0,1),t(25,0,2)]);dispatch('touchmove',[t(-90,0,1),t(90,0,2)]);dispatch('touchend',[t(-90,0,1)],[t(90,0,2)]);dispatch('touchmove',[t(-45,40,1)]);dispatch('touchend',[],[t(-45,40,1)]);
          const a=state();check(a[0]>3&&a[1]>20&&a[2]>20,'pinch & one finger '+a);
          single(-70,-65);const b=state();check(b[1]<a[1]-20&&b[2]<a[2]-20,'one finger pan '+b);
          check(counter.textContent==='2 / 3','zoom must not swipe');
          single(0,0);single(0,0);check(state()[0]===1,'double tap reset');single(0,0);single(0,0);check(state()[0]>2,'double tap zoom');
          document.querySelector('[data-gallery-step="1"]').click();check(counter.textContent==='3 / 3'&&state()[0]===1,'button reset');
          document.querySelector('#gallery-viewer-close').click();check(!document.querySelector('#gallery-viewer').open,'close');
          return 'PASS';
        })()
        """
        webView.callAsyncJavaScript("return await ("+js+");", arguments: [:], in: nil, in: .page) { result in
            switch result { case .success(let value): print("System WebKit:",value); case .failure(let e): self.failed=true; print("FAIL WebKit",e.localizedDescription) }
            self.next()
        }
    }
}
let runner=Runner()
runner.next()
DispatchQueue.main.asyncAfter(deadline:.now()+20){ print("WebKit timeout"); exit(2) }
app.run()
