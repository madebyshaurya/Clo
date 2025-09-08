#!/usr/bin/env python3
"""
Simple script to create placeholder icons for the clo Chrome extension
"""

try:
    from PIL import Image, ImageDraw, ImageFont
    print("PIL available - creating high-quality icons")
    PIL_AVAILABLE = True
except ImportError:
    print("PIL not available - creating simple placeholder icons with basic drawing")
    PIL_AVAILABLE = False

import os

def create_icon_with_pil(size, filename):
    """Create icon using PIL with high quality"""
    # Create image with gradient background
    img = Image.new('RGB', (size, size), color='white')
    draw = ImageDraw.Draw(img)
    
    # Gradient background (purple to blue)
    for y in range(size):
        color_factor = y / size
        r = int(102 + (118 - 102) * color_factor)
        g = int(126 + (186 - 126) * color_factor) 
        b = int(234 + (162 - 234) * color_factor)
        draw.line([(0, y), (size, y)], fill=(r, g, b))
    
    # Draw clothing icon (shirt outline)
    margin = size // 4
    center = size // 2
    
    # Shirt outline
    shirt_points = [
        (center - margin//2, margin),  # Top left
        (center - margin, margin + margin//3),  # Shoulder left
        (center - margin, size - margin),  # Bottom left
        (center + margin, size - margin),  # Bottom right
        (center + margin, margin + margin//3),  # Shoulder right
        (center + margin//2, margin),  # Top right
    ]
    
    draw.polygon(shirt_points, outline='white', width=2)
    
    # Add "clo" text if size is large enough
    if size >= 48:
        try:
            font_size = max(12, size // 6)
            font = ImageFont.load_default()
            text = "clo"
            bbox = draw.textbbox((0, 0), text, font=font)
            text_width = bbox[2] - bbox[0]
            text_height = bbox[3] - bbox[1]
            text_x = (size - text_width) // 2
            text_y = size - margin//2 - text_height
            draw.text((text_x, text_y), text, fill='white', font=font)
        except:
            pass
    
    img.save(filename)
    print(f"Created {filename} ({size}x{size})")

def create_simple_icon(size, filename):
    """Create simple icon without PIL"""
    # Create SVG icon
    svg_content = f'''<?xml version="1.0" encoding="UTF-8"?>
<svg width="{size}" height="{size}" viewBox="0 0 {size} {size}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="grad1" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" style="stop-color:#667eea;stop-opacity:1" />
      <stop offset="100%" style="stop-color:#764ba2;stop-opacity:1" />
    </linearGradient>
  </defs>
  <rect width="{size}" height="{size}" fill="url(#grad1)" rx="{size//8}"/>
  <path d="M{size//4} {size//4} L{size//2} {size//3} L{size*3//4} {size//4} L{size*3//4} {size*3//4} L{size//4} {size*3//4} Z" 
        fill="none" stroke="white" stroke-width="2"/>
  <text x="{size//2}" y="{size*4//5}" text-anchor="middle" fill="white" font-family="Arial, sans-serif" font-size="{max(10, size//6)}">clo</text>
</svg>'''
    
    # Save as SVG first
    svg_filename = filename.replace('.png', '.svg')
    with open(svg_filename, 'w') as f:
        f.write(svg_content)
    
    print(f"Created {svg_filename} ({size}x{size})")
    
    # Note: For production, you'd want to convert SVG to PNG
    # For now, Chrome can use SVG icons in development
    return svg_filename

def main():
    # Create icons directory if it doesn't exist
    os.makedirs('icons', exist_ok=True)
    
    sizes = [16, 48, 128]
    
    if PIL_AVAILABLE:
        for size in sizes:
            create_icon_with_pil(size, f'icons/icon{size}.png')
    else:
        print("Creating SVG icons (install Pillow for PNG icons)")
        for size in sizes:
            create_simple_icon(size, f'icons/icon{size}.png')

if __name__ == "__main__":
    main()