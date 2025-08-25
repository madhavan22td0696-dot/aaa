# 🖼️ ImageOptimizer

A powerful, privacy-focused, client-side image compression tool that helps developers and content creators optimize their images without compromising quality or privacy.

## ✨ Features

- **🔒 Privacy First**: All processing happens in your browser - images never leave your device
- **📱 Mobile Optimized**: Beautiful, responsive design that works perfectly on all devices
- **🎯 Multiple Formats**: Support for JPEG, PNG, WebP, and GIF formats
- **⚡ Fast Processing**: Optimized algorithms for quick image compression
- **📊 Quality Analysis**: Detailed metrics including SSIM, PSNR, and compression ratios
- **🔄 Split View**: Interactive before/after comparison with adjustable slider
- **☁️ Cloud Integration**: Optional Google Drive and Dropbox support
- **🎨 Professional UI**: Clean, modern interface with smooth animations

## 🚀 Quick Start

### Prerequisites
- Node.js 18+ 
- npm or yarn

### Installation
```bash
# Clone the repository
git clone <your-repo-url>
cd imageoptimizer

# Install dependencies
npm install

# Start development server
npm start
```

### Development
```bash
# Start development server
npm run dev

# Build for production
npm run build

# Run tests
npm test
```

## 🌐 Live Demo

Visit [your-domain.com](https://your-domain.com) to see ImageOptimizer in action.

## 🏗️ Architecture

- **Frontend**: Vanilla JavaScript with Bootstrap 5
- **Backend**: Node.js HTTP server
- **Image Processing**: Browser-based compression using browser-image-compression
- **Styling**: Custom CSS with responsive design
- **Deployment**: Multiple deployment options (Docker, PM2, Cloud platforms)

## 📱 Mobile Experience

The application features comprehensive mobile optimizations:
- Touch-friendly split view controls
- Responsive layout for all screen sizes
- Optimized touch interactions
- Progressive Web App capabilities

## 🔧 Configuration

### Environment Variables
```env
NODE_ENV=production
PORT=8000
MAX_FILE_SIZE=52428800
MAX_CONCURRENT_UPLOADS=5
LOG_LEVEL=info
```

### Cloud Storage (Optional)
```env
GOOGLE_API_KEY=your-google-api-key
DROPBOX_ACCESS_TOKEN=your-dropbox-token
```

## 🚀 Deployment

### Option 1: PM2 (Recommended)
```bash
# Install PM2
npm install -g pm2

# Start production
pm2 start ecosystem.config.js --env production

# Setup startup
pm2 save && pm2 startup
```

### Option 2: Docker
```bash
# Quick deployment
docker-compose up -d

# Manual build
docker build -t imageoptimizer .
docker run -p 8000:8000 imageoptimizer
```

### Option 3: Cloud Platforms
- **Heroku**: `git push heroku main`
- **Vercel**: `vercel --prod`
- **Netlify**: `netlify deploy --prod`

For detailed deployment instructions, see [DEPLOYMENT.md](./DEPLOYMENT.md).

## 📊 Performance

- **Image Processing**: Client-side for maximum privacy
- **Caching**: Intelligent static asset caching
- **Compression**: Multiple quality levels and format options
- **Mobile**: Optimized for touch devices and small screens

## 🔒 Security

- **Content Security Policy**: Strict CSP headers
- **Security Headers**: XSS protection, frame options, content type options
- **Input Validation**: File type and size validation
- **HTTPS Ready**: SSL/TLS configuration included

## 🧪 Testing

```bash
# Health check
curl http://localhost:8000/health

# Load testing
npm install -g artillery
artillery quick --count 100 --num 10 http://localhost:8000
```

## 📈 Monitoring

- **PM2 Dashboard**: Real-time monitoring and metrics
- **Log Management**: Structured logging with rotation
- **Health Checks**: Built-in health monitoring
- **Performance Metrics**: Response time and resource usage

## 🤝 Contributing

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'Add amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

## 📄 License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## 🙏 Acknowledgments

- [Bootstrap](https://getbootstrap.com/) for the responsive UI framework
- [browser-image-compression](https://github.com/Donaldcwl/browser-image-compression) for image processing
- [Bootstrap Icons](https://icons.getbootstrap.com/) for beautiful icons

## 📞 Support

- **Documentation**: [DEPLOYMENT.md](./DEPLOYMENT.md)
- **Issues**: GitHub Issues
- **Discussions**: GitHub Discussions

## 🎯 Roadmap

- [ ] Batch processing improvements
- [ ] Advanced image filters
- [ ] API endpoints for integration
- [ ] Progressive Web App features
- [ ] Social sharing capabilities
- [ ] Analytics dashboard

---

**Made with ❤️ for developers and creators**

Your images, your privacy, your control.
