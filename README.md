# BanDai Shop

BanDai Shop là website thương mại điện tử bán đồ điện tử, được phát triển trong học phần Công nghệ Web. Dự án gồm cửa hàng trực tuyến dành cho khách hàng và trang quản trị dành cho người vận hành cửa hàng.

## Định hướng

- **Cửa hàng trực tuyến** — Duyệt và tìm kiếm sản phẩm, quản lý giỏ hàng, thanh toán qua VNPay, theo dõi đơn hàng và gửi đánh giá.
- **Quản trị cửa hàng** — Quản lý sản phẩm, danh mục, tồn kho và đơn hàng. Theo dõi doanh thu, xuất báo cáo PDF và xử lý phản hồi của khách hàng.
- **Ứng dụng AI** — Kết hợp tìm kiếm theo từ khóa và ngữ nghĩa, hỗ trợ khách chọn sản phẩm qua chatbot và hỗ trợ quản trị viên phân tích phản hồi.

## Công nghệ

| Thành phần | Công nghệ và vai trò |
| --- | --- |
| Frontend | Angular, TypeScript, RxJS và Tailwind CSS cho giao diện cửa hàng và quản trị |
| Backend | Node.js, Express và TypeScript cho REST API và logic nghiệp vụ |
| Cơ sở dữ liệu và bộ nhớ đệm | PostgreSQL và Prisma cho dữ liệu nghiệp vụ, Redis cho phiên đăng nhập, giỏ hàng và giữ tồn kho |
| Tác vụ nền | RabbitMQ cho gửi email, cập nhật chỉ mục sản phẩm và phân tích phản hồi |
| AI và tìm kiếm | Google Gemini và Qdrant cho chatbot, phân tích phản hồi và tìm kiếm ngữ nghĩa |
| Tích hợp và môi trường phát triển | VNPay cho thanh toán, MinIO hoặc S3 cho lưu trữ ảnh, Docker Compose cho các dịch vụ cục bộ |
