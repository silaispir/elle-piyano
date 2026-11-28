# Elle Piyano

🔗 **Canlı demo:** https://elle-piyano.vercel.app

Web kamerasıyla el hareketlerini algılayıp (MediaPipe Hand Landmarker) piyano çalan tarayıcı uygulaması. Bir şarkı seçince her adımda hangi el hareketini yapman gerektiğini sırayla gösterir.

## Hareketler

**Sağ el notayı seçer** (orta oktav):

| Hareket | Nota |
|---|---|
| ☝️ 1 parmak (işaret) | Do |
| ✌️ 2 parmak | Re |
| 3 parmak | Mi |
| 4 parmak (başparmak içeride) | Fa |
| 🖐️ 5 parmak | Sol |
| 🤘 işaret + serçe | La |
| 🤙 başparmak + serçe | Si |
| 👍 sadece başparmak | üst Do |
| ✊ yumruk | bırak (aynı notayı tekrar çalmak için önce yumruk yap) |

**Sol el değiştirir** (sol el görünmüyorsa normal):

| Hareket | Etki |
|---|---|
| 🖐️ açık | üst oktav |
| ✊ yumruk | alt oktav |
| ☝️ işaret | diyez (#) |
| ✌️ | üst oktav + diyez |
| 🤘 | alt oktav + diyez |

## Şarkı ekleme

`+ Şarkı ekle` ile notaları yaz: `Mi Mi Fa Sol` veya `E4 E4 F4 G4`. Oktav için sayı (`Sol3`, `Do5`), diyez `#`, bemol `b`, süre `:2`. Şarkılar tarayıcıda saklanır.

## Çalıştırma

```bash
python -m http.server 5174
# http://localhost:5174
```

Kamerasız deneme: `A S D F G H J K` tuşları (Shift = diyez, Z/X basılı = alt/üst oktav).
