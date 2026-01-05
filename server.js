const express = require('express');
const { Cluster } = require('puppeteer-cluster');
const puppeteer = require('puppeteer-extra');
const StealthPlugin = require('puppeteer-extra-plugin-stealth');
const cors = require('cors');

// 1. Activate Stealth Mode (Hides that this is a bot)
puppeteer.use(StealthPlugin());

const app = express();
app.use(cors());

let cluster;

async function startServer() {
    // 2. Launch the Cluster
    // We limit maxConcurrency to 3 to keep your CPU usage low.
    cluster = await Cluster.launch({
        concurrency: Cluster.CONCURRENCY_CONTEXT, // Uses tabs instead of full browsers (saves RAM)
        maxConcurrency: 3, 
        puppeteerOptions: {
            headless: "new",
            args: [
                '--no-sandbox',
                '--disable-setuid-sandbox',
                '--disable-dev-shm-usage',
                '--disable-accelerated-2d-canvas',
                '--disable-gpu'
            ]
        }
    });

    // 3. Define the Extraction Task
    await cluster.task(async ({ page, data: targetUrl }) => {
        // A. Network Blocking (Like Brave Browser)
        await page.setRequestInterception(true);
        page.on('request', (req) => {
            const rType = req.resourceType();
            const u = req.url();
            
            // Block heavy assets to save bandwidth/CPU
            if (['image', 'font', 'stylesheet', 'media'].includes(rType)) {
                req.abort();
            } 
            // Block known ad scripts
            else if (u.includes('popunder') || u.includes('tracker') || u.includes('ads') || u.includes('analytics')) {
                req.abort();
            }
            else {
                req.continue();
            }
        });

        // B. Video Sniffing (Find the .m3u8 or .mp4)
        const videoPromise = new Promise((resolve) => {
            // If no video found in 15 seconds, give up
            const timeout = setTimeout(() => resolve(null), 15000);

            page.on('response', (response) => {
                const url = response.url();
                // Check if the network response is a video stream
                if (url.includes('.m3u8') || (url.includes('.mp4') && !url.includes('blob'))) {
                    clearTimeout(timeout);
                    resolve(url);
                }
            });
        });

        // C. Visit the URL
        try {
            await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 20000 });
            // Wait for the sniffer to catch the link
            return await videoPromise;
        } catch (error) {
            return null;
        }
    });

    // 4. API Route
    app.get('/play', async (req, res) => {
        const url = req.query.url;
        if (!url) return res.status(400).send('Error: Provide a URL');

        try {
            // Execute the cluster task
            const streamUrl = await cluster.execute(url);

            if (streamUrl) {
                // Return a clean HTML5 player
                res.send(`
                    <!DOCTYPE html>
                    <html>
                    <head>
                        <meta name="viewport" content="width=device-width, initial-scale=1.0">
                        <style>body{margin:0;background:black;height:100vh;display:flex;align-items:center;justify-content:center;}</style>
                    </head>
                    <body>
                        <video controls autoplay width="100%" height="100%" style="max-height:100vh;">
                            <source src="${streamUrl}" type="application/x-mpegURL">
                            <source src="${streamUrl}" type="video/mp4">
                            Your browser does not support the video tag.
                        </video>
                    </body>
                    </html>
                `);
            } else {
                res.status(404).send('Video source not found or timeout.');
            }
        } catch (err) {
            console.error(err);
            res.status(500).send('Server Busy or Error.');
        }
    });

    const PORT = process.env.PORT || 3000;
    app.listen(PORT, () => console.log(`Proxy running on port ${PORT}`));
}

startServer();
