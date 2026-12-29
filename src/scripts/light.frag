precision highp float;
uniform vec2 S;uniform vec4 P,I,B;uniform vec2 D;uniform float K;
// P: xa ya xb yb (lowest point of the top arc, highest point of the bottom arc). I: light of A, B, lens. B: blur of A, B, lens. D: radius, depth of light. All px.
float edge(float s,float b){return smoothstep(-1.,1.,s/(b*1.6));}
float arc(float s,float b){float d=D.y+b*.9;return edge(s,b)*exp(-max(s,0.)/d)*(D.y+b*.25)/d;}
float fade(float n){n=smoothstep(-.12,.62,n);return n*n;}
float h(vec2 p){p=fract(p*vec2(.1031,.1030));p+=dot(p,p.yx+33.33);return fract((p.x+p.y)*p.x);}
void main(){vec2 p=vec2(gl_FragCoord.x,S.y-gl_FragCoord.y)/K;float R=D.x;
 vec2 a=p-vec2(P.x,P.y-R),b=p-vec2(P.z,P.w+R);
 float sa=R-length(a),sb=R-length(b);
 float A=arc(sa,B.x)*fade(a.y/R)*I.x,C=arc(sb,B.y)*fade(-b.y/R)*I.y;
 vec3 c=vec3(.347,0.,0.)*A+vec3(.973,.423,.009)*C;            // #9F0000 and #FCAE17 as linear light, simply added
 vec3 ca=vec3(1.,0.,-1.)*(1.5+B.z*.12);                        // glass bends each wavelength a little differently
 vec3 l=vec3(edge(sa+ca.r,B.z)*edge(sb+ca.r,B.z),edge(sa,B.z)*edge(sb,B.z),edge(sa+ca.b,B.z)*edge(sb+ca.b,B.z));
 float m=exp(-max(min(sa,sb),0.)/(D.y*.9));
 c+=l*vec3(.95,.83,.60)*I.z*(.5+.5*m);
 float g=h(floor(gl_FragCoord.xy))-.5;
 c*=1.+g*mix(.3,.13,clamp(c.g,0.,1.));c=c/(1.+max(c-.75,0.)*.6);c+=vec3(.00105,.0007,.0007);
 gl_FragColor=vec4(pow(clamp(c,0.,1.),vec3(1./2.2))+g*.008,1.);}
