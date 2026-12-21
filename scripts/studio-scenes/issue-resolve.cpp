// Edge-aware resolve for the low-sample Cycles stills. A five-tap
// undecimated B-spline kernel dilates across progressively coarser scales.
// Derive edge weights from a pilot exposure to avoid tracing sample noise.
// Input/output are interleaved 8-bit sRGB, 1600 x 1200.
#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <vector>
struct Color {
    float r,g,b;
    Color operator *(float w) const { return {r*w,g*w,b*w}; }
    Color operator +(Color a) const { return {r+a.r,g+a.g,b+a.b}; }
    Color operator -(Color a) const { return {r-a.r,g-a.g,b-a.b}; }
    float norm() const {return r*r+g*g+b*b;}
};
constexpr int w=1600,h=1200;
using Plate=std::vector<Color>;
static int idx(int x,int y){return std::clamp(x,0,w-1)+w*std::clamp(y,0,h-1);}
static void pass(const Plate &src,const Plate &guide,Plate &out,int step,float sigma) {
    constexpr float k[5]={1,4,6,4,1};
    float scale=1/(sigma*sigma*3);
    #pragma omp parallel for
    for(int y=0;y<h;y++){
        for(int x=0;x<w;x++){
            int i=x+y*w;
            Color center=guide[i], value={};
            float sum=0;
            for(int dy=-2;dy<=2;dy++)for(int dx=-2;dx<=2;dx++){
                int j=idx(x+dx*step,y+dy*step);
                float d=(center-guide[j]).norm()*scale;
                float a=(k[dx+2]*k[dy+2])/(1+d+d*d);
                value=value+src[j]*a;
                sum+=a;
            }
            out[i]=value*(1/sum);
        }
    }
}
int main(int argc,char **argv){
    const float s = argc==2 ? std::atof(argv[1]) : 1;
    std::vector<unsigned char> bytes(w*h*3);
    if(std::fread(bytes.data(),1,bytes.size(),stdin)!=bytes.size())return 2;
    Plate p(w*h),a(w*h),b(w*h),c(w*h);
    for(int i=0;i<w*h;i++)p[i]={float(bytes[3*i]),float(bytes[3*i+1]),float(bytes[3*i+2])};
    pass(p,p,a,1,300);
    pass(p,a,b,1,52*s);
    pass(b,b,a,2,42*s);
    pass(a,a,c,3,26*s);
    pass(c,c,a,5,13*s);
    auto byte=[](float n){return (unsigned char)std::clamp(n+.5f,0.f,255.f);};
    for(int i=0;i<w*h;i++){
        Color v=a[i]+(c[i]-a[i])*.14f+(b[i]-a[i])*.08f;
        bytes[3*i]=byte(v.r);bytes[3*i+1]=byte(v.g);bytes[3*i+2]=byte(v.b);
    }
    return std::fwrite(bytes.data(),1,bytes.size(),stdout)==bytes.size()?0:1;
}
