# Pakai Node.js 20 LTS Alpine (ringan)
FROM node:20-alpine

# Install ffmpeg untuk fitur stiker video, python3 + yt-dlp untuk download video,
# serta font DejaVu + Noto Emoji agar stiker teks (termasuk emoji) tampil benar.
RUN apk add --no-cache ffmpeg python3 py3-pip fontconfig ttf-dejavu font-noto-emoji && \
    pip3 install --no-cache-dir --break-system-packages yt-dlp

# Set working directory
WORKDIR /app

# Copy package files dulu (manfaatkan Docker layer cache)
COPY package*.json ./

# Install dependencies (production only)
RUN npm ci --omit=dev

# Copy semua source code
COPY . .

# Buat folder session agar volume bisa di-mount di sini
RUN mkdir -p /app/session

# Jalankan bot
CMD ["node", "index.js"]
