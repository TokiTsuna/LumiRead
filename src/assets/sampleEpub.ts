import JSZip from 'jszip';

export async function createSampleEpubBlob(): Promise<Blob> {
  const zip = new JSZip();

  // 1. mimetype (must be uncompressed first file per EPUB spec)
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });

  // 2. META-INF/container.xml
  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`,
  );

  // 3. Chapters content
  const chapter1 = `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml">
<head>
  <title>第一篇 始计篇</title>
</head>
<body>
  <h1 style="font-size:1.8rem;border-bottom:2px solid rgba(217,119,6,0.3);padding-bottom:0.5rem;margin-top:1.5rem;margin-bottom:1.2rem;">第一篇 始计篇</h1>
  <div class="original" style="font-weight:500;padding:1rem;background:rgba(0,0,0,0.03);border-left:4px solid #d97706;border-radius:0.375rem;margin-bottom:1.2rem;text-indent:0;">
    孙子曰：兵者，国之大事，死生之地，存亡之道，不可不察也。
  </div>
  <p style="margin-bottom:1.2rem;text-indent:2em;">故经之以五事，校之以计，而索其情：一曰道，二曰天，三曰地，四曰将，五曰法。</p>
  <p class="commentary" style="margin-bottom:1.2rem;text-indent:2em;font-size:0.95em;opacity:0.9;">【释义】孙子说：战争是国家的大事，关系到军民的生死，国家的存亡，是不可以不认真考察研究的。因此，要通过对敌我五个方面的基本要素进行比较，探索战争胜负的情势。这五个要素是：道（政治）、天（天时）、地（地利）、将（将帅）、法（法制）。</p>
  
  <h2 style="font-size:1.4rem;margin-top:1.2rem;margin-bottom:0.8rem;">校之以计</h2>
  <div class="original" style="font-weight:500;padding:1rem;background:rgba(0,0,0,0.03);border-left:4px solid #d97706;border-radius:0.375rem;margin-bottom:1.2rem;text-indent:0;">
    主孰有道？将孰有能？天地孰得？法令孰行？兵众孰强？士卒孰练？赏罚孰明？吾以此知胜负矣。
  </div>
  <p class="commentary" style="margin-bottom:1.2rem;text-indent:2em;font-size:0.95em;opacity:0.9;">【释义】哪一方的君主更有道义民心？哪一方的将领更有才能？哪一方占据了更好的天时地利？哪一方的法令更能贯彻执行？哪一方的武器装备更精良？哪一方的士兵训练更有素？哪一方的赏罚更公正分明？通过这些比较，我就能预知谁胜谁负了。</p>

  <h2 style="font-size:1.4rem;margin-top:1.2rem;margin-bottom:0.8rem;">兵者诡道</h2>
  <div class="original" style="font-weight:500;padding:1rem;background:rgba(0,0,0,0.03);border-left:4px solid #d97706;border-radius:0.375rem;margin-bottom:1.2rem;text-indent:0;">
    兵者，诡道也。故能而示之不能，用而示之不用，近而示之远，远而示之近。利而诱之，乱而取之，实而备之，强而避之，怒而挠之，卑而骄之，佚而劳之，亲而离之。攻其无备，出其不意。此兵家之胜，不可先传也。
  </div>
  <p class="commentary" style="margin-bottom:1.2rem;text-indent:2em;font-size:0.95em;opacity:0.9;">【释义】用兵打仗是一种变化莫测的策略行为。能打却装作不能打，要用却装作不用；要攻打近处却装作要攻打远处，要攻打远处却装作要攻打近处。以利益诱惑敌人，乘敌混乱而攻取之；敌力量充实时就要防备，敌势力强盛时就要避其锐气；用挑衅激怒敌人使其失去理智，装作卑微使敌人骄傲轻敌；敌人安逸时就设法使其疲惫，敌人团结时就设法离间。在敌人没有防备的地方进攻，在敌人意料不到的时间出击。这是军事家取胜的秘诀，是无法事先机械传授的。</p>
</body>
</html>`;

  const chapter2 = `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml">
<head>
  <title>第二篇 作战篇</title>
</head>
<body>
  <h1 style="font-size:1.8rem;border-bottom:2px solid rgba(217,119,6,0.3);padding-bottom:0.5rem;margin-top:1.5rem;margin-bottom:1.2rem;">第二篇 作战篇</h1>
  <div class="original" style="font-weight:500;padding:1rem;background:rgba(0,0,0,0.03);border-left:4px solid #d97706;border-radius:0.375rem;margin-bottom:1.2rem;text-indent:0;">
    孙子曰：凡用兵之法，驰车千驷，革车千乘，带甲十万，千里馈粮。则内外之费，宾客之用，胶漆之材，车甲之奉，日费千金，然后十万之师举矣。
  </div>
  <p class="commentary" style="margin-bottom:1.2rem;text-indent:2em;font-size:0.95em;opacity:0.9;">【释义】孙子说：大凡用兵作战的通则是：要出动轻车千辆，重车千辆，全副武装的士卒十万人，并向千里之外运送粮草。那么前方与后方的各项开销、接待使节的用度、维护保养车甲的材料消耗，每天要耗费千金之巨，然后这十万大军才能开拔出动。</p>

  <h2 style="font-size:1.4rem;margin-top:1.2rem;margin-bottom:0.8rem;">兵贵胜，不贵久</h2>
  <div class="original" style="font-weight:500;padding:1rem;background:rgba(0,0,0,0.03);border-left:4px solid #d97706;border-radius:0.375rem;margin-bottom:1.2rem;text-indent:0;">
    故兵贵胜，不贵久。故知兵之将，民之司命，国家安危之主也。
  </div>
  <p class="commentary" style="margin-bottom:1.2rem;text-indent:2em;font-size:0.95em;opacity:0.9;">【释义】因此，军队作战以速胜为贵，而不宜旷日持久。懂得用兵的将帅，是掌握人民生命的主宰，是决定国家安危的栋梁。</p>
</body>
</html>`;

  const chapter3 = `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml">
<head>
  <title>第三篇 谋攻篇</title>
</head>
<body>
  <h1 style="font-size:1.8rem;border-bottom:2px solid rgba(217,119,6,0.3);padding-bottom:0.5rem;margin-top:1.5rem;margin-bottom:1.2rem;">第三篇 谋攻篇</h1>
  <div class="original" style="font-weight:500;padding:1rem;background:rgba(0,0,0,0.03);border-left:4px solid #d97706;border-radius:0.375rem;margin-bottom:1.2rem;text-indent:0;">
    孙子曰：凡用兵之法，全国为上，破国次之；全军为上，破军次之；全旅为上，破旅次之；全卒为上，破卒次之；全伍为上，破伍次之。是故百战百胜，非善之善者也；不战而屈人之兵，善之善者也。
  </div>
  <p class="commentary" style="margin-bottom:1.2rem;text-indent:2em;font-size:0.95em;opacity:0.9;">【释义】孙子说：大凡用兵的原则，使敌国完整降服是上策，击破敌国次之；使敌人全军降服是上策，击破敌军次之。所以，百战百胜，还算不上最高明；不通过直接交战就使敌人屈服，才是最高明的境界。</p>

  <h2 style="font-size:1.4rem;margin-top:1.2rem;margin-bottom:0.8rem;">知彼知己，百战不殆</h2>
  <div class="original" style="font-weight:500;padding:1rem;background:rgba(0,0,0,0.03);border-left:4px solid #d97706;border-radius:0.375rem;margin-bottom:1.2rem;text-indent:0;">
    故知胜有五：知可以战与不可以战者胜，识众寡之用者胜，上下同欲者胜，以虞待不虞者胜，将能而君不御者胜。此五者，知胜之道也。故曰：知彼知己，百战不殆；不知彼而知己，一胜一负；不知彼不知己，每战必殆。
  </div>
  <p class="commentary" style="margin-bottom:1.2rem;text-indent:2em;font-size:0.95em;opacity:0.9;">【释义】预见胜利有五条准则：懂得何时可以打、何时不可打的能胜；懂得兵力多寡不同用法的能胜；全军上下同心同德的能胜；以自己的充分准备对付敌人的猝不及防的能胜；将领精通军事而君王不加盲目干涉的能胜。这五条就是预见胜利的规律。所以说：了解敌人也了解自己，百战都不会有危险；不了解敌人而了解自己，胜负各半；既不了解敌人也不了解自己，每次交战都必定陷入危险。</p>
</body>
</html>`;

  const chapter4 = `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml">
<head>
  <title>第四篇 军形篇</title>
</head>
<body>
  <h1 style="font-size:1.8rem;border-bottom:2px solid rgba(217,119,6,0.3);padding-bottom:0.5rem;margin-top:1.5rem;margin-bottom:1.2rem;">第四篇 军形篇</h1>
  <div class="original" style="font-weight:500;padding:1rem;background:rgba(0,0,0,0.03);border-left:4px solid #d97706;border-radius:0.375rem;margin-bottom:1.2rem;text-indent:0;">
    孙子曰：昔之善战者，先为不可胜，以待敌之可胜。不可胜在己，可胜在敌。故善战者，能为不可胜，不能使敌之必可胜。故曰：胜可知，而不可为。
  </div>
  <p class="commentary" style="margin-bottom:1.2rem;text-indent:2em;font-size:0.95em;opacity:0.9;">【释义】孙子说：古时善于用兵作战的人，首先创造条件使自己立于不可战胜的地位，然后等待敌人出现漏洞露出破绽。使自己不可战胜的主动权掌握在自己手中，而能否战胜敌人则取决于敌人是否犯错。所以善战者能做到让自己不被战胜，但不能保证敌人必定能被战胜。所以说：胜利可以预见，但不能强求强造。</p>
</body>
</html>`;

  const chapter5 = `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml">
<head>
  <title>第五篇 兵势篇</title>
</head>
<body>
  <h1 style="font-size:1.8rem;border-bottom:2px solid rgba(217,119,6,0.3);padding-bottom:0.5rem;margin-top:1.5rem;margin-bottom:1.2rem;">第五篇 兵势篇</h1>
  <div class="original" style="font-weight:500;padding:1rem;background:rgba(0,0,0,0.03);border-left:4px solid #d97706;border-radius:0.375rem;margin-bottom:1.2rem;text-indent:0;">
    孙子曰：凡治众如治寡，分数是也；斗众如斗寡，形名是也；三军之众，可使必受敌而无败者，奇正是也；兵之所加，如以碫投卵者，虚实是也。
  </div>
  <p class="commentary" style="margin-bottom:1.2rem;text-indent:2em;font-size:0.95em;opacity:0.9;">【释义】治理大军就像治理少数人一样，依靠的是合理的编制与组织架构（分数）；指挥大军作战就像指挥少数人作战一样，依靠的是明确的旗帜与号令（形名）；统率三军主力与敌交锋而不会溃败，依靠的是奇兵与正兵的灵活变化；军队攻击敌人就像用巨石砸在鸡蛋上那样摧枯拉朽，依靠的是以实击虚的力量集中。</p>
</body>
</html>`;

  zip.file('OEBPS/chapter1.xhtml', chapter1);
  zip.file('OEBPS/chapter2.xhtml', chapter2);
  zip.file('OEBPS/chapter3.xhtml', chapter3);
  zip.file('OEBPS/chapter4.xhtml', chapter4);
  zip.file('OEBPS/chapter5.xhtml', chapter5);

  // 4. EPUB 3 Navigation Document (nav.xhtml)
  const navXhtml = `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head>
  <title>目录 - 孙子兵法精读</title>
</head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>目录</h1>
    <ol>
      <li><a href="chapter1.xhtml">第一篇 始计篇</a></li>
      <li><a href="chapter2.xhtml">第二篇 作战篇</a></li>
      <li><a href="chapter3.xhtml">第三篇 谋攻篇</a></li>
      <li><a href="chapter4.xhtml">第四篇 军形篇</a></li>
      <li><a href="chapter5.xhtml">第五篇 兵势篇</a></li>
    </ol>
  </nav>
</body>
</html>`;
  zip.file('OEBPS/nav.xhtml', navXhtml);

  // 5. EPUB 2 NCX Document (toc.ncx)
  const tocNcx = `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head>
    <meta name="dtb:uid" content="urn:uuid:lumiread-suntzu-sample"/>
    <meta name="dtb:depth" content="1"/>
    <meta name="dtb:totalPageCount" content="0"/>
    <meta name="dtb:maxPageNumber" content="0"/>
  </head>
  <docTitle><text>孙子兵法精读 (LumiRead 示例)</text></docTitle>
  <docAuthor><text>孙武 (春秋)</text></docAuthor>
  <navMap>
    <navPoint id="np-1" playOrder="1">
      <navLabel><text>第一篇 始计篇</text></navLabel>
      <content src="chapter1.xhtml"/>
    </navPoint>
    <navPoint id="np-2" playOrder="2">
      <navLabel><text>第二篇 作战篇</text></navLabel>
      <content src="chapter2.xhtml"/>
    </navPoint>
    <navPoint id="np-3" playOrder="3">
      <navLabel><text>第三篇 谋攻篇</text></navLabel>
      <content src="chapter3.xhtml"/>
    </navPoint>
    <navPoint id="np-4" playOrder="4">
      <navLabel><text>第四篇 军形篇</text></navLabel>
      <content src="chapter4.xhtml"/>
    </navPoint>
    <navPoint id="np-5" playOrder="5">
      <navLabel><text>第五篇 兵势篇</text></navLabel>
      <content src="chapter5.xhtml"/>
    </navPoint>
  </navMap>
</ncx>`;
  zip.file('OEBPS/toc.ncx', tocNcx);

  // 6. OPF Package File (content.opf)
  const contentOpf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="BookId" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="BookId">urn:uuid:lumiread-suntzu-sample</dc:identifier>
    <dc:title>孙子兵法精读 (经典珍藏版)</dc:title>
    <dc:creator>孙武</dc:creator>
    <dc:language>zh-CN</dc:language>
    <dc:publisher>LumiRead Open Classics</dc:publisher>
    <dc:description>中国现存最早的兵书，也是世界上最早的军事著作，被誉为“兵学圣典”。</dc:description>
    <meta property="dcterms:modified">2026-08-22T00:00:00Z</meta>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="ch1" href="chapter1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="chapter2.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch3" href="chapter3.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch4" href="chapter4.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch5" href="chapter5.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine toc="ncx">
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
    <itemref idref="ch3"/>
    <itemref idref="ch4"/>
    <itemref idref="ch5"/>
  </spine>
</package>`;
  zip.file('OEBPS/content.opf', contentOpf);

  return zip.generateAsync({ type: 'blob', mimeType: 'application/epub+zip' });
}
