import base64,sys,os
N='node_modules/'
libs={'xlsx':N+'xlsx/dist/xlsx.full.min.js','mammoth':N+'mammoth/mammoth.browser.min.js','pdflib':N+'pdf-lib/dist/pdf-lib.min.js','jszip':N+'jszip/dist/jszip.min.js','pdfmake':N+'pdfmake/build/pdfmake.min.js','vfs':N+'pdfmake/build/vfs_fonts.js','pdfjs':N+'pdfjs-dist/build/pdf.min.js','pdfworker':N+'pdfjs-dist/build/pdf.worker.min.js'}
tpl=open('src/index.tpl.html',encoding='utf-8').read()
css=open('src/app.css',encoding='utf-8').read()
js=open('src/app.js',encoding='utf-8').read()
L=''
for k,p in libs.items():
    L+='<script type="text/plain" id="lib-%s">%s</script>\n'%(k,base64.b64encode(open(p,'rb').read()).decode())
out=tpl.replace('/*CSS*/',css).replace('<!--LIBS-->',L).replace('/*JS*/',js.replace('</script','<\\/script'))
open(sys.argv[1],'w',encoding='utf-8').write(out)
print(len(out)//1024,'KB')
